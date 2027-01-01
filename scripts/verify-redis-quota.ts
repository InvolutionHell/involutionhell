import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DAY, MINUTE } from "../lib/ai/chat-quota";
import { quotaCommand } from "../lib/ai/redis-quota";

// 直接执行线上使用的 Lua。固定时钟后可以在一次测试里覆盖分钟、跨日与历史窗口。
const start = Date.UTC(2026, 0, 1);
const ip = "192.0.2.1";
const lines: string[] = [];
const expected: unknown[] = [];
function check(command: (string | number)[], reply: unknown) {
  lines.push(command.map((v) => JSON.stringify(v)).join(" "));
  expected.push(reply);
}
function reserve(
  address: string,
  image: boolean,
  now: number,
  reply: number[],
) {
  const { script, keys, args } = quotaCommand(address, image, now);
  check(["EVAL", script, keys.length, ...keys, ...args], reply);
}

const [text, , day] = quotaCommand(ip, false, start).keys;
const [image] = quotaCommand(ip, true, start).keys;
for (let i = 0; i < 10; i++) reserve(ip, false, start, [9 - i, 99 - i]);
for (let i = 0; i < 4; i++) reserve(ip, false, start, [-1, 89]);
for (let i = 0; i < 5; i++) reserve(ip, true, start, [4 - i, 89 - i]);
for (let i = 0; i < 3; i++) reserve(ip, true, start, [-1, 84]);
check(["MGET", text, image, day], ["10", "5", "15"]);

// 另一个访客继承旧版窗口。分钟或日任意一档拒绝，都不应消耗另一档。
const other = "192.0.2.2";
const [key, prev, today, yesterday] = quotaCommand(other, false, start).keys;
check(["SET", prev, 10], "OK");
check(["SET", yesterday, 20], "OK");
reserve(other, false, start, [-1, 79]);
reserve(other, false, start + MINUTE / 2, [4, 80]);
check(["SET", today, 100], "OK");
reserve(other, false, start + 2 * MINUTE, [9, -1]);
check(["EXISTS", quotaCommand(other, false, start + 2 * MINUTE).keys[0]], 0);
// 损坏的分钟键不能掩盖日限额，跨日边界仍受前一天影响。
check(["DEL", key], 1);
check(["RPUSH", key, "bad"], 1);
reserve(other, false, start, [-2, -1]);
reserve(other, false, start + DAY, [9, -1]);
reserve(other, false, start + DAY * 1.5, [9, 49]);
check(["MGET", text, image, day], ["10", "5", "15"]);

for (const name of [text, image, day]) lines.push("PTTL " + name);
// 只在无网络、无主机挂载的临时容器里启动 Redis，通过 Unix 套接字读写。
const imageRef =
  "redis:8.0-alpine@sha256:5f61955be8ab2ccee9372b84ae4d4da2e2b156f87281e3f218544055e7ee04d4";
const run = `
redis-server --port 0 --save "" --appendonly no --dir /tmp --unixsocket /tmp/redis.sock --unixsocketperm 600 >/tmp/redis.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in $(seq 1 100); do
  if [ -S /tmp/redis.sock ]; then break; fi
  sleep 0.05
done
redis-cli -s /tmp/redis.sock --json
`;
const output = execFileSync(
  "docker",
  [
    "run",
    "--rm",
    "-i",
    "--network",
    "none",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=32m,mode=1777",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    "64",
    "--memory",
    "96m",
    "--user",
    "redis",
    "--entrypoint",
    "sh",
    imageRef,
    "-ec",
    run,
  ],
  { encoding: "utf8", input: lines.join("\n") + "\n", timeout: 120_000 },
);
const replies: unknown[] = output
  .trim()
  .split(/\r?\n/)
  .map((line) => JSON.parse(line));
assert.equal(replies.length, lines.length);
assert.deepEqual(replies.slice(0, expected.length), expected);
for (const [index, period] of [MINUTE, MINUTE, DAY].entries()) {
  const ttl = replies[expected.length + index];
  assert.ok(typeof ttl === "number" && ttl > 0 && ttl <= 2 * period + 1000);
}
console.log(
  "Redis 验证通过。22 次请求只扣 15 次日额度，分钟和日限额拒绝、历史窗口、坏键、过期及跨日计数正确。",
);
