import { Redis } from "@upstash/redis";
import type { Contact } from "@/app/[locale]/charity/progress";

export const CONTACTS_KEY = "ih:charity:musicbraille:v1:contacts";

export function storage() {
  // 地址与凭据必须来自同一个配置，禁止把另一套服务的令牌发往不匹配的地址。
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
    return new Redis({
      url,
      token,
      retry: { retries: 0 },
      signal: () => AbortSignal.timeout(2500),
      enableAutoPipelining: false,
    });
  }
  throw new Error("Board storage unavailable");
}

// 配置中的初始联系人与存储中的变更可能重叠。按编号去重，检查容量并写入时不允许其他请求插入。
// 仅传入初始联系人编号，原有记录在满额时仍能更新。
const saveContactScript = `
local key = KEYS[1]
local id, value, limit = ARGV[1], ARGV[2], tonumber(ARGV[3])
local fields = redis.call("HKEYS", key)
local count = #fields
local seen = {}
for _, field in ipairs(fields) do seen[field] = true end
for i = 4, #ARGV do
  local field = ARGV[i]
  if not seen[field] then
    count = count + 1
    seen[field] = true
  end
end
if count >= limit and not seen[id] then return 0 end
redis.call("HSET", key, id, value)
return 1
`;

export function contactCommand(
  row: Contact,
  initial: Contact[],
  limit: number,
) {
  return {
    script: saveContactScript,
    keys: [CONTACTS_KEY],
    args: [row.id, JSON.stringify(row), limit, ...initial.map(({ id }) => id)],
  };
}

export async function saveContact(
  redis: Redis,
  row: Contact,
  initial: Contact[],
  limit: number,
): Promise<boolean> {
  const { script, keys, args } = contactCommand(row, initial, limit);
  const result: unknown = await redis.eval(script, keys, args);
  if (result === 0) return false;
  if (result !== 1) throw new Error("Board update not confirmed");
  return true;
}
