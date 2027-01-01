import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { CONTACTS_KEY, contactCommand } from "../app/api/charity-board/storage";
import { CONTACT_LIMIT, type Contact } from "../app/[locale]/charity/progress";

function record(i: number): Contact {
  return {
    id: "cafebabe-1234-4123-8123-" + String(i).padStart(12, "0"),
    name: "Fixture",
    organization: "Fixture",
    group: "institution",
    status: "planned",
    note: "",
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
}

const seed = Array.from({ length: CONTACT_LIMIT - 1 }, (_, i) => record(i));
const lines: string[] = [];
const expected: unknown[] = [];
function check(input: (string | number)[], reply: unknown) {
  lines.push(input.map((v) => JSON.stringify(v)).join(" "));
  expected.push(reply);
}
function add(row: Contact, reply: number) {
  const { script, keys, args } = contactCommand(row, seed, CONTACT_LIMIT);
  check(["EVAL", script, keys.length, ...keys, ...args], reply);
}

// 两次提交使用同一份初始快照，只有一个新联系人能获得最后的名额。
const last = record(CONTACT_LIMIT - 1);
const overflow = record(CONTACT_LIMIT);
add(last, 1);
add(overflow, 0);
add({ ...seed[0], note: "updated" }, 1);
add({ ...last, note: "updated" }, 1);
add(overflow, 0);
check(["HLEN", CONTACTS_KEY], 2);
check(["HEXISTS", CONTACTS_KEY, overflow.id], 0);
check(
  ["HGET", CONTACTS_KEY, last.id],
  JSON.stringify({ ...last, note: "updated" }),
);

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
assert.deepEqual(replies, expected);
console.log(
  "公益看板 Redis 验证通过。最后一个名额仅接受一次新增，满额后仍可更新初始记录和新记录。",
);
