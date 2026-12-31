import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

const root = mkdtempSync(join(tmpdir(), "pr-docs-"));
const source = join(root, "source");
const checkout = join(root, "checkout");
const oldPath = "content/docs/原文 1.md";
const newPath = "content/docs/新文 2.md";
const scripts = resolve("scripts");
// 预提交钩子会传入外层仓库和索引位置，临时仓库必须独立。
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (name.startsWith("GIT_")) delete env[name];
}

function git(cwd: string, ...args: string[]) {
  execFileSync("git", ["-c", "core.hooksPath=", ...args], {
    cwd,
    env,
    stdio: "pipe",
  });
}

function check(script: string, base = "main", ref = "refs/pull/1/merge") {
  return spawnSync(process.execPath, [join(scripts, script)], {
    cwd: checkout,
    encoding: "utf8",
    env: { ...env, GITHUB_BASE_REF: base, GITHUB_REF: ref },
  });
}

beforeAll(() => {
  mkdirSync(join(source, "content/docs"), { recursive: true });
  git(source, "init", "-b", "main");
  git(source, "config", "user.name", "CI");
  git(source, "config", "user.email", "ci@example.invalid");
  git(source, "config", "commit.gpgsign", "false");
  writeFileSync(
    join(source, "next.config.mjs"),
    `
    export default {
      async headers() { return [{ source: "/:path*", headers: [] }]; },
      async rewrites() { return [{ source: "/docs/:path*", destination: "/api/:path*" }]; },
    };
  `,
  );
  writeFileSync(join(source, oldPath), "---\ntitle: 示例\n---\n");
  git(source, "add", ".");
  git(source, "commit", "-m", "基线");
  git(source, "switch", "-c", "topic");
  git(source, "mv", oldPath, newPath);
  git(source, "commit", "-m", "改名");
  git(source, "switch", "main");
  git(source, "merge", "--no-ff", "topic", "-m", "合并预览");
  git(root, "clone", "--depth=1", pathToFileURL(source).href, checkout);
}, 30000);

afterAll(() => rmSync(root, { recursive: true, force: true }));

it("单层克隆也能拦截改名后缺少摘要的中文文档", () => {
  const result = check("check-frontmatter-description.mjs");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(newPath);
}, 15000);

it("全站响应头和代理规则不能掩盖旧中文路径缺少重定向", () => {
  const result = check("check-doc-paths.mjs");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(oldPath);
}, 15000);

it("接受由配置函数生成的真实重定向", () => {
  const config = join(checkout, "next.config.mjs");
  const original = readFileSync(config);
  try {
    writeFileSync(
      config,
      `
      const paths = ["/docs/原文 1"];
      export default {
        async redirects() {
          return paths.map(source => ({ source, destination: "/docs/new", statusCode: 301 }));
        },
      };
    `,
    );
    const result = check("check-doc-paths.mjs");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("redirect 已覆盖");
  } finally {
    writeFileSync(config, original);
  }
}, 15000);

it.each(["check-doc-paths.mjs", "check-frontmatter-description.mjs"])(
  "%s 在可比较且没有文档差异时通过",
  (script) => {
    const result = check(script, "main", "");
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  },
);

it.each(["check-doc-paths.mjs", "check-frontmatter-description.mjs"])(
  "%s 在 CI 缺少比较基线时必须失败",
  (script) => {
    const result = check(script, "missing", "");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("merge-base");
  },
);
