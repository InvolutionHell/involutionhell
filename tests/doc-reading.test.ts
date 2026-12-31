import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Root } from "mdast";
import { describe, expect, it } from "vitest";
import { remarkReadingTime } from "@/lib/doc-reading";

function minutes(...children: Root["children"]) {
  const file = { data: { readingMinutes: 0 } };
  remarkReadingTime()({ type: "root", children }, file);
  return file.data.readingMinutes;
}

describe("remarkReadingTime", () => {
  it("按正文估算中英文阅读时间，忽略元数据和链接地址", () => {
    expect(minutes()).toBe(1);
    expect(
      minutes(
        { type: "yaml", value: "字".repeat(1000) },
        {
          type: "paragraph",
          children: [
            {
              type: "link",
              url: "a/".repeat(800),
              children: [{ type: "text", value: "字".repeat(200) }],
            },
            { type: "text", value: "word ".repeat(100) },
          ],
        },
      ),
    ).toBe(1);
    expect(minutes({ type: "text", value: "汉".repeat(401) })).toBe(2);
    expect(minutes({ type: "text", value: "word ".repeat(201) })).toBe(2);
  });

  it("仅代码块折半", () => {
    expect(minutes({ type: "code", value: "test ".repeat(400) })).toBe(1);
    expect(minutes({ type: "code", value: "test ".repeat(401) })).toBe(2);
    expect(minutes({ type: "inlineCode", value: "test ".repeat(400) })).toBe(2);
  });
});

const script = resolve("scripts/generate-doc-updates.mts");

function generate(cwd: string) {
  // Node 22.18 之前执行 .mts 需显式启用类型剥离。
  execFileSync(process.execPath, ["--experimental-strip-types", script], {
    cwd,
  });
  return JSON.parse(
    readFileSync(join(cwd, "generated/doc-updates.json"), "utf8"),
  );
}

it("按实际文件追溯迁移前的人工正文提交，浅克隆沿用快照并纳入新修改", () => {
  const root = mkdtempSync(join(tmpdir(), "doc-updates-"));
  const repo = join(root, "repo");
  const shallow = join(root, "shallow");
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
  };
  function git(cwd: string, ...args: string[]) {
    execFileSync("git", args, { cwd, env });
  }
  function commit(day: number, message: string, name = "Editor", cwd = repo) {
    const date = `2025-01-0${day}T12:00:00+08:00`;
    git(cwd, "add", ".");
    execFileSync(
      "git",
      [
        "-c",
        `user.name=${name}`,
        "-c",
        "user.email=editor@example.test",
        "commit",
        "-qm",
        message,
      ],
      {
        cwd,
        env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      },
    );
    return date;
  }

  try {
    mkdirSync(join(repo, "app/docs"), { recursive: true });
    mkdirSync(join(repo, "generated"));
    mkdirSync(join(repo, "content"));
    git(repo, "init", "-q");
    writeFileSync(
      join(repo, "app/docs/中文 文档.md"),
      "\uFEFF---\ntitle: 旧\n---\n正文  \n",
    );
    const zh = commit(1, "write");
    writeFileSync(join(repo, "app/docs/中文 文档.en.md"), "Translation");
    const en = commit(2, "translate");
    renameSync(join(repo, "app/docs"), join(repo, "content/docs"));
    commit(3, "move");
    writeFileSync(
      join(repo, "content/docs/中文 文档.md"),
      "---\ntitle: 新\n---\n正文\n",
    );
    commit(4, "metadata");
    writeFileSync(join(repo, "content/docs/中文 文档.en.md"), "automated");
    writeFileSync(join(repo, "content/docs/only-bot.en.mdx"), "automated");
    commit(5, "automatic", "sync[bot]");
    writeFileSync(join(repo, "content/docs/中文 文档.md"), "generated");
    commit(6, "sync\n\n[SKIP CI]");
    const saved = { "中文 文档.md": zh, "中文 文档.en.md": en };
    expect(generate(repo)).toEqual(saved);
    commit(7, "save dates");
    git(root, "clone", "-q", "--depth=1", pathToFileURL(repo).href, shallow);
    expect(generate(shallow)).toEqual(saved);
    writeFileSync(
      join(shallow, "content/docs/中文 文档.en.md"),
      "Updated translation",
    );
    const updated = commit(8, "edit translation", "Editor", shallow);
    expect(generate(shallow)).toEqual({ ...saved, "中文 文档.en.md": updated });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
