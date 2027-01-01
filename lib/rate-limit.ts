import { isIP } from "node:net";
import { Redis } from "@upstash/redis";
import { ChatQuota, type RateLimitResult } from "@/lib/ai/chat-quota";
import { quotaCommand } from "@/lib/ai/redis-quota";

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

let client: Redis | undefined;
function getRedis(): Redis | null {
  if (client) return client;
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
    if (url && token) {
      // 写入后失去响应时不能重放扣减。每次请求单独开始超时计时。
      client = new Redis({
        url,
        token,
        retry: { retries: 0 },
        signal: () => AbortSignal.timeout(1500),
        enableAutoPipelining: false,
      });
      return client;
    }
  }
  return null;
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

/** 聊天和提问建议共用文本额度。先同步计数，远端异常或切换时仍受同一窗口约束。 */
export async function limitChat(
  req: Request,
  hasImage = false,
): Promise<RateLimitResult> {
  const ip = getClientIp(req);
  const now = Date.now();
  const { result: local, cancel } = quota.reserve(ip, hasImage, now);
  if (!local.success) return local;
  const command = quotaCommand(ip, hasImage, now);
  let reply: unknown;
  try {
    const redis = getRedis();
    if (!redis) {
      warnOnce();
      return local;
    }
    reply = await redis.eval(command.script, command.keys, command.args);
  } catch {
    // 无法确认写入结果时继续保留本机计数，不泄露服务地址、令牌和异常详情。
    warnOnce();
    return local;
  }
  if (!Array.isArray(reply) || reply.length !== command.windows.length) {
    warnOnce();
    return local;
  }
  let result = local;
  for (const [i, { limit, reset }] of command.windows.entries()) {
    // -1 表示整笔拒绝，-2 或无效响应只让对应窗口回退到本机。
    const remaining: unknown = reply[i];
    if (remaining === -1) {
      if (result.success || reset >= result.reset)
        result = { success: false, limit, remaining: 0, reset };
    } else if (
      typeof remaining !== "number" ||
      !Number.isSafeInteger(remaining) ||
      remaining < 0 ||
      remaining >= limit
    ) {
      warnOnce();
    } else if (result.success && remaining < result.remaining) {
      result = { success: true, limit, remaining, reset };
    }
  }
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
