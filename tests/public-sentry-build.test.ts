import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const verify = resolve("scripts/verify-public-sentry-build.mjs");
const origin = "https://o42.ingest.example.invalid";
const dsn = "https://" + "a".repeat(32) + "@o42.ingest.example.invalid/34";
const policy = "default-src 'self'; connect-src 'self' " + origin;

function run({
  client = dsn,
  address = dsn,
  header = policy,
  source = "/:path*",
  extension = "js",
  enforce = false,
  singleQuoted = false,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "ih-sentry-build-"));
  try {
    const chunks = join(root, ".next/static/chunks/app");
    mkdirSync(chunks, { recursive: true });
    const key = enforce
      ? "Content-Security-Policy"
      : "Content-Security-Policy-Report-Only";
    const headers = [{ key, value: header }];
    writeFileSync(
      join(root, ".next/routes-manifest.json"),
      JSON.stringify({ headers: [{ source, headers }] }),
    );
    writeFileSync(
      join(chunks, "page." + extension),
      "const address = " +
        (singleQuoted ? "'" + client + "'" : JSON.stringify(client)),
    );
    // 仅在新临时目录里检查合成产物，既不加载应用也不启动网络服务。
    const result = spawnSync(process.execPath, [verify], {
      cwd: root,
      env: {
        NODE_ENV: "test",
        NEXT_PUBLIC_SENTRY_DSN: address,
        SystemRoot: process.env.SystemRoot,
      },
      encoding: "utf8",
      timeout: 5000,
    });
    expect(result.error).toBeUndefined();
    expect(result.stdout + result.stderr).not.toContain(dsn);
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("正式构建的浏览器监控配置", () => {
  it("公开项目与全站连接策略一致", () => {
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("浏览器构建与 CSP");
  });

  it("也支持单引号产物和全站强制策略", () => {
    expect(run({ enforce: true, singleQuoted: true }).status).toBe(0);
  });

  it.each([
    { client: dsn + "5" },
    { source: "/private" },
    { extension: "js.map" },
    { header: policy + ".other.invalid" },
    { header: "img-src " + origin },
    { header: "connect-src 'self'; " + policy },
    { address: "" },
  ])("拒绝项目、资源或策略不匹配的产物 %#", (options) => {
    const result = run(options);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("无法确认浏览器构建");
  });
});
