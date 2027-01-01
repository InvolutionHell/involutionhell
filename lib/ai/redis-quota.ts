import { DAY, LIMIT, MINUTE } from "./chat-quota";

// 沿用既有的窗口键和上一个窗口的加权算法，不因切换实现而清空额度。
// 同一脚本先检查两档，均未拒绝才扣减；坏键单独降级，另一档仍可明确拒绝。
const reserve = `
local now = tonumber(ARGV[1])

local function counter(key)
  local value = redis.pcall("GET", key)
  if value == false or value == "0" then return 0 end
  if type(value) ~= "string" or #value > 12 or not value:match("^[1-9]%d*$") then
    return nil
  end
  return tonumber(value)
end

local function remaining(i, period, limit)
  local current, previous = counter(KEYS[i]), counter(KEYS[i + 1])
  if not current or not previous then return -2 end
  local weighted = math.floor((1 - (now % period) / period) * previous)
  return math.max(-1, limit - current - weighted - 1)
end

local function debit(key, period)
  if redis.call("INCR", key) == 1 then
    redis.call("PEXPIRE", key, 2 * period + 1000)
  end
end

local minute, day = tonumber(ARGV[2]), tonumber(ARGV[4])
local m = remaining(1, minute, tonumber(ARGV[3]))
local d = remaining(3, day, tonumber(ARGV[5]))
if m ~= -1 and d ~= -1 then
  if m >= 0 then debit(KEYS[1], minute) end
  if d >= 0 then debit(KEYS[3], day) end
end
return {m, d}
`;

export function quotaCommand(ip: string, hasImage: boolean, now: number) {
  function window(kind: keyof typeof LIMIT, period: number) {
    const prefix = `ratelimit:chat:${kind}:${ip}:`;
    const bucket = Math.floor(now / period);
    return {
      keys: [prefix + bucket, prefix + (bucket - 1)],
      limit: LIMIT[kind],
      reset: (bucket + 1) * period,
    };
  }
  const minute = window(hasImage ? "image" : "text", MINUTE);
  const day = window("daily", DAY);
  return {
    script: reserve,
    keys: [...minute.keys, ...day.keys],
    args: [now, MINUTE, minute.limit, DAY, day.limit],
    windows: [minute, day],
  };
}
