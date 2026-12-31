import { execFileSync, spawnSync } from "node:child_process";

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function baseRevision() {
  if (/^refs\/pull\/\d+\/merge$/.test(process.env.GITHUB_REF ?? "")) {
    // 浅克隆仍可读取合并对象的原始父提交，第一父提交就是此次 CI 的准确基线。
    const parents = git("cat-file", "-p", "HEAD")
      .split("\n\n", 1)[0]
      .match(/^parent [0-9a-f]{40}$/gm);
    if (parents?.length !== 2) throw new Error("PR 检查需要 GitHub 的合并提交");
    const base = parents[0].slice("parent ".length);
    if (spawnSync("git", ["cat-file", "-e", base]).status !== 0) {
      git("fetch", "--no-tags", "--depth=1", "origin", base);
    }
    return base;
  }

  const branch = process.env.GITHUB_BASE_REF || "main";
  const remote = `refs/remotes/origin/${branch}`;
  const ref =
    spawnSync("git", ["show-ref", "--verify", "--quiet", remote]).status === 0
      ? remote
      : `refs/heads/${branch}`;
  return git("merge-base", ref, "HEAD").trim();
}

export function listPrDocPaths(filter) {
  // 重命名拆成删除旧路径和新增新路径。以 NUL 分隔，保留中文、空格等原始文件名。
  return git(
    "diff",
    "--no-renames",
    "--name-only",
    "-z",
    `--diff-filter=${filter}`,
    baseRevision(),
    "HEAD",
    "--",
    "content/docs/",
  )
    .split("\0")
    .filter((name) => /\.mdx?$/.test(name));
}
