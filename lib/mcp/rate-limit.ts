import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { Redis } from "@upstash/redis";
import { lastForwardedAddress } from "@/lib/mcp/request";

const LIMIT = 30;
const WINDOW_MS = 60_000;
const MAX_ADDRESSES = 1024;
const windows = new Map<string, number[]>();
let cachedRedis: Redis | undefined;
let warnedUpstash = false;

type Decision =
  | { success: true }
  | { success: false; retryAfterSeconds: number };

function getRedis(): Redis | null {
  if (cachedRedis) return cachedRedis;
  // 按集成成对选取，不能把某个服务的令牌发到另一套地址。
  for (const [urlName, tokenName] of [
    ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
    [
      "UPSTASH_REDIS_REST_KV_REST_API_URL",
      "UPSTASH_REDIS_REST_KV_REST_API_TOKEN",
    ],
    ["KV_REST_API_URL", "KV_REST_API_TOKEN"],
  ]) {
    const url = process.env[urlName]?.trim();
    const token = process.env[tokenName]?.trim();
    if (!url || !token) continue;
    cachedRedis = new Redis({
      url,
      token,
      retry: { retries: 0 },
      signal: () => AbortSignal.timeout(1500),
      enableAutoPipelining: false,
    });
    return cachedRedis;
  }
  return null;
}

// 每个地址只存一个短期有序集合。多实例同时检索时原子清理、检查和记账。
// 同毫秒的请求用不同成员区分，拒绝不续期。返回 0 表示放行，否则返回等待毫秒数。
const searchWindow = `
local key = KEYS[1]
local now, window, limit = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
redis.call("ZREMRANGEBYSCORE", key, "-inf", now - window)
if redis.call("ZCARD", key) >= limit then
  local oldest = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
  return math.max(1, tonumber(oldest[2]) + window - now)
end
redis.call("ZADD", key, now, ARGV[4])
redis.call("PEXPIRE", key, window)
return 0
`;

function clientIp(headers: Headers | undefined): string {
  const address = lastForwardedAddress(headers);
  if (address.includes("%")) return "anonymous";
  switch (isIP(address)) {
    case 4:
      return address;
    case 6:
      return new URL(`http://[${address}]`).hostname;
    default:
      return "anonymous";
  }
}

function denied(waitMs: number): Decision {
  return {
    success: false,
    retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
  };
}

function localLimit(address: string, now: number): Decision {
  // 按最后一次放行时间排列。只清理队首空闲地址，满额时拒绝新地址以保留活动窗口。
  const cutoff = now - WINDOW_MS;
  for (const [key, times] of windows) {
    const latest = times[times.length - 1];
    if (latest > cutoff) {
      if (windows.size >= MAX_ADDRESSES && !windows.has(address)) {
        return denied(latest - cutoff);
      }
      break;
    }
    windows.delete(key);
  }
  const times = windows.get(address) ?? [];
  while (times.length && times[0] <= cutoff) times.shift();
  if (times.length >= LIMIT) return denied(times[0] - cutoff);
  times.push(now);
  windows.delete(address);
  windows.set(address, times);
  return { success: true };
}

function warnUpstashUnavailable() {
  if (warnedUpstash) return;
  warnedUpstash = true;
  console.warn("[mcp] 分布式限流不可用，继续执行本机限流");
}

export async function limitMcpSearch(
  headers: Headers | undefined,
): Promise<Decision> {
  const address = clientIp(headers);
  // 先同步计入本机窗口，远端超时、失联或恢复都不能重置可用次数。
  const now = Date.now();
  const local = localLimit(address, now);
  if (!local.success) return local;
  try {
    const redis = getRedis();
    if (!redis) return local;
    const wait: unknown = await redis.eval(
      searchWindow,
      [`ratelimit:mcp:search:${address}`],
      [now, WINDOW_MS, LIMIT, randomUUID()],
    );
    if (typeof wait !== "number" || !Number.isSafeInteger(wait) || wait < 0) {
      warnUpstashUnavailable();
      return local;
    }
    return wait === 0 ? local : denied(Math.min(wait, WINDOW_MS));
  } catch {
    warnUpstashUnavailable();
    return local;
  }
}
