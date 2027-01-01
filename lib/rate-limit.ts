import { isIP } from "node:net";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { ChatQuota, LIMIT, type RateLimitResult } from "@/lib/ai/chat-quota";

export type { RateLimitResult } from "@/lib/ai/chat-quota";

// Next 可能把两个 API 路由编译成不同模块，确保同一进程里的所有路由共享本机额度。
// 多进程、跨机器或重启后的连续性依靠 Redis，本机窗口只负责兜底。
const shared = globalThis as typeof globalThis & {
  __ihChatQuotaV1?: ChatQuota;
};
const quota = (shared.__ihChatQuotaV1 ??= new ChatQuota());

let warned = false;
function warnOnce() {
  if (warned) return;
  warned = true;
  console.warn("[rate-limit] 分布式限流不可用，聊天和建议继续执行本机限流。");
}

function getRedis(): Redis | null {
  // 只使用同一集成下的完整配置，不能把一套服务的令牌发往另一套地址。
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
    if (url && token) return new Redis({ url, token });
  }
  return null;
}

let limiters: Record<keyof typeof LIMIT, Ratelimit> | undefined;
function distributed() {
  if (limiters) return limiters;
  const redis = getRedis();
  if (!redis) return null;
  const create = (kind: keyof typeof LIMIT) =>
    new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(
        LIMIT[kind],
        kind === "daily" ? "24 h" : "60 s",
      ),
      timeout: 1500,
      ephemeralCache: false,
      // 可选分析功能会自行输出外部异常，限流路径仅保留脱敏告警。
      analytics: false,
      prefix: "ratelimit:chat:" + kind,
    });
  limiters = {
    text: create("text"),
    image: create("image"),
    daily: create("daily"),
  };
  return limiters;
}

function getClientIp(req: Request): string {
  // 站点只允许可信反代访问 Next 监听端口。取反代写入的末项，不使用透传的其他来源头。
  const chain = req.headers.get("x-forwarded-for") ?? "";
  const ip = chain.slice(chain.lastIndexOf(",") + 1).trim();
  if (ip.includes("%")) return "anonymous";
  switch (isIP(ip)) {
    case 4:
      return ip;
    case 6:
      return new URL("http://[" + ip + "]").hostname;
    default:
      return "anonymous";
  }
}

async function checkRemote(
  limiter: Ratelimit,
  ip: string,
): Promise<RateLimitResult | null> {
  try {
    const result = await limiter.limit(ip);
    void result.pending.catch(warnOnce);
    if (result.reason === "timeout") {
      warnOnce();
      return null;
    }
    return {
      success: result.success,
      limit: result.limit,
      remaining: result.remaining,
      reset: result.reset,
    };
  } catch {
    warnOnce();
    return null;
  }
}

/** 聊天和提问建议共用文本额度。先同步计数，远端异常或切换时仍受同一窗口约束。 */
export async function limitChat(
  req: Request,
  hasImage = false,
): Promise<RateLimitResult> {
  const ip = getClientIp(req);
  const { result: local, cancel } = quota.reserve(ip, hasImage, Date.now());
  if (!local.success) return local;
  let remote;
  try {
    remote = distributed();
  } catch {
    warnOnce();
    return local;
  }
  if (!remote) {
    warnOnce();
    return local;
  }

  // 两档独立处理，任意一档明确拒绝时，另一档故障不能覆盖这个拒绝。
  const [minute, day] = await Promise.all([
    checkRemote(hasImage ? remote.image : remote.text, ip),
    checkRemote(remote.daily, ip),
  ]);
  let result = local;
  for (const entry of [minute, day]) {
    if (!entry) continue;
    if (!entry.success) {
      if (result.success || entry.reset >= result.reset) result = entry;
    } else if (result.success && entry.remaining < result.remaining) {
      result = entry;
    }
  }
  // 明确的 429 没有使用模型。超时或掉线时已放行的请求仍由本机计数。
  if (!result.success) cancel();
  return result;
}

/** 生成 429 响应，带标准 Retry-After 和 X-RateLimit-* 头 */
export function rateLimitResponse(result: RateLimitResult): Response {
  const retryAfterSec = Math.max(
    1,
    Math.ceil((result.reset - Date.now()) / 1000),
  );
  return new Response(
    JSON.stringify({
      error: "请求太频繁了，喘口气再来。",
      code: "rate_limited",
      retryAfter: retryAfterSec,
    }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
        "Retry-After": String(retryAfterSec),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": String(result.remaining),
        "X-RateLimit-Reset": String(result.reset),
      },
    },
  );
}
