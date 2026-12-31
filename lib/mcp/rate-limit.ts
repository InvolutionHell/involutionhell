import { isIP } from "node:net";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { lastForwardedAddress } from "@/lib/mcp/request";

const LIMIT = 30;
const WINDOW_MS = 60_000;
const MAX_ADDRESSES = 1024;
const windows = new Map<string, number[]>();
let cachedLimiter: Ratelimit | null | undefined;
let warnedUpstash = false;

type Decision =
  | { success: true }
  | { success: false; retryAfterSeconds: number };

function firstEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value?.trim()) return value;
  }
  return undefined;
}

function getLimiter(): Ratelimit | null {
  if (cachedLimiter !== undefined) return cachedLimiter;
  const url = firstEnv(
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_KV_REST_API_URL",
    "KV_REST_API_URL",
  );
  const token = firstEnv(
    "UPSTASH_REDIS_REST_TOKEN",
    "UPSTASH_REDIS_REST_KV_REST_API_TOKEN",
    "KV_REST_API_TOKEN",
  );
  if (!url || !token) {
    cachedLimiter = null;
    return cachedLimiter;
  }

  cachedLimiter = new Ratelimit({
    redis: new Redis({ url, token }),
    limiter: Ratelimit.slidingWindow(LIMIT, "60 s"),
    prefix: "ratelimit:mcp:search",
  });
  return cachedLimiter;
}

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
  const local = localLimit(address, Date.now());
  if (!local.success) return local;
  try {
    const limiter = getLimiter();
    if (!limiter) return local;
    const result = await limiter.limit(address);
    void result.pending.catch(warnUpstashUnavailable);
    if (result.reason === "timeout") warnUpstashUnavailable();
    return result.success ? local : denied(result.reset - Date.now());
  } catch {
    warnUpstashUnavailable();
    return local;
  }
}
