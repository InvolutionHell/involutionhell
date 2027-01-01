import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const output = "generated/doc-updates.json";
const prefix = "content/docs/";
const paths = ["content/docs/*.md", "content/docs/*.mdx"];
const options = {
  env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  maxBuffer: 64 * 1024 * 1024,
};

function git(...args: string[]) {
  return execFileSync("git", args, { ...options, encoding: "utf8" });
}

function history() {
  const shallowFile = git("rev-parse", "--git-path", "shallow").trim();
  const boundaries = new Set(
    existsSync(shallowFile)
      ? readFileSync(shallowFile, "utf8").trim().split("\n")
      : [],
  );
  const fields = git(
    "log",
    "--no-merges",
    "--topo-order",
    "--reverse",
    "--raw",
    "-z",
    "-M",
    "--no-abbrev",
    "--format=%x00%H%x00%cI%x00%an%x00%ae%x00%B",
    "--",
    ...paths,
    "app/docs/*.md",
    "app/docs/*.mdx",
  ).split("\0");
  const changes = [];
  let date = "";
  let skip = false;
  let boundary = false;
  for (let i = 0; i < fields.length - 1; ) {
    const field = fields[i++];
    if (!field) {
      // 浅克隆的边界提交会把整棵树列为新增，不能用来推断文件日期。
      boundary = boundaries.has(fields[i++]);
      date = fields[i++];
      const author = fields[i++] + " " + fields[i++];
      const message = fields[i++];
      skip =
        /\[bot\]|\bbot\b|github-actions|dependabot|renovate|imgbot/i.test(
          author,
        ) || /\[skip ci\]/i.test(message);
      continue;
    }
    const [, , before, after, status] = field.split(" ");
    const from = fields[i++];
    const path = status.startsWith("R") ? fields[i++] : from;
    if (!boundary)
      changes.push({ date, skip, before, after, status, from, path });
  }
  return { changes, shallow: boundaries.size > 0 };
}

function readBodies(ids: Set<string>) {
  // 部分克隆只比较本地已有的 blob，禁止构建期间按文件联网补取。
  const objects = git(
    "rev-list",
    "--objects",
    "--missing=print",
    "--no-object-names",
    "HEAD",
    "--",
    "app/docs",
    "content/docs",
  );
  for (const line of objects.split("\n")) {
    if (line.startsWith("?")) ids.delete(line.slice(1));
  }
  const bodies = new Map<string, string>();
  if (!ids.size) return bodies;
  const blobs = execFileSync("git", ["cat-file", "--batch"], {
    ...options,
    input: [...ids].join("\n") + "\n",
  });
  for (let start = 0; start < blobs.length; ) {
    const end = blobs.indexOf(10, start);
    const [id, , size] = blobs.toString("utf8", start, end).split(" ");
    start = end + 1;
    const text = blobs.toString("utf8", start, start + Number(size));
    bodies.set(
      id,
      text
        .trimStart()
        .replace(/^---\r?\n[\s\S]*?\n---(?:\r?\n|$)/, "")
        .replace(/[ \t]+$/gm, "")
        .trim(),
    );
    start += Number(size) + 1;
  }
  return bodies;
}

function main() {
  if (!existsSync(".git")) {
    console.warn("[doc-updates] 无 Git 仓库，保留已提交的更新时间");
    return;
  }
  const { changes, shallow } = history();
  const dates = new Map<string, string>();
  if (shallow && existsSync(output)) {
    const saved: Record<string, string> = JSON.parse(
      readFileSync(output, "utf8"),
    );
    for (const [path, date] of Object.entries(saved))
      dates.set(prefix + path, date);
  }
  const ids = new Set<string>();
  for (const { skip, before, after, status } of changes) {
    if (!skip && before !== after && status !== "A" && status !== "D") {
      ids.add(before);
      ids.add(after);
    }
  }
  const bodies = readBodies(ids);
  for (const { date, skip, before, after, status, from, path } of changes) {
    if (from !== path) {
      const previous = dates.get(from);
      if (previous) dates.set(path, previous);
      dates.delete(from);
    }
    if (status === "D" || status === "A") dates.delete(path);
    if (skip || status === "D" || before === after) continue;
    if (bodies.has(before) && bodies.get(before) === bodies.get(after))
      continue;
    dates.set(path, date);
  }

  const result: Record<string, string> = {};
  for (const path of git("ls-files", "-z", "--", ...paths).split("\0")) {
    const date = dates.get(path);
    if (date) result[path.slice(prefix.length)] = date;
  }
  writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
  console.log(
    `[doc-updates] ${Object.keys(result).length} 份文档有人工更新时间`,
  );
}

main();
