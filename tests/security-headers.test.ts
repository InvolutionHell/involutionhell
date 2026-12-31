import type { NextConfig } from "next";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import nextConfig from "../next.config.mjs";

// 导入配置时不要启动 MDX 索引生成。
vi.mock("fumadocs-mdx/next", () => ({
  createMDX: () => (config: NextConfig) => config,
}));

vi.mock("@sentry/nextjs", () => ({
  withSentryConfig: (config: NextConfig) => config,
}));

async function headersFor(path: string) {
  const response = await unstable_getResponseFromNextConfig({
    url: `https://example.test${path}`,
    nextConfig,
  });
  return response.headers;
}

const reportOnly = "Content-Security-Policy-Report-Only";

describe("全站安全响应头", () => {
  afterEach(() => vi.unstubAllEnvs());

  test.each(["/", "/zh/docs/learn", "/en/events", "/api/chat", "/logo.svg"])(
    "%s 使用全站策略，CSP 仅报告",
    async (path) => {
      const headers = await headersFor(path);
      expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
      expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(headers.get("Referrer-Policy")).toBe(
        "strict-origin-when-cross-origin",
      );
      expect(headers.get("Permissions-Policy")).toBe(
        "camera=(), microphone=(), geolocation=()",
      );
      expect(headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
      expect(headers.get(reportOnly)).toContain("default-src 'self'");
      expect(headers.has("Content-Security-Policy")).toBe(false);
    },
  );

  test.each(["/zh/sso/authorize", "/en/sso/authorize"])(
    "%s 保留更严格的防嵌入策略，同时继承全站响应头",
    async (path) => {
      const headers = await headersFor(path);
      expect(headers.get("X-Frame-Options")).toBe("DENY");
      expect(headers.get("Content-Security-Policy")).toBe(
        "frame-ancestors 'none'",
      );
      expect(headers.get(reportOnly)).toBe(
        (await headersFor("/")).get(reportOnly),
      );
      expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    },
  );

  test("全站规则先匹配，SSO 覆盖只作用于对应路径", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const sources = rules.map(({ source }) => source);
    const globalIndex = sources.indexOf("/:path*");
    expect(globalIndex).toBeGreaterThanOrEqual(0);
    expect(sources.indexOf("/:locale/sso/:path*")).toBeGreaterThan(globalIndex);

    const headers = await headersFor("/zh/docs/sso/authorize");
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(headers.has("Content-Security-Policy")).toBe(false);
  });

  test("浏览器本地观察 CSP，不指定报告上传地址", async () => {
    const headers = await headersFor("/zh/feed");
    const reporting = headers
      .get(reportOnly)
      ?.split(/;\s*/)
      .filter((part) => /^report-(to|uri)\b/i.test(part));
    expect(reporting).toEqual(["report-to csp"]);
    expect(headers.has("Reporting-Endpoints")).toBe(false);
    expect(headers.has("Report-To")).toBe(false);
  });

  test("微信分享封面域名只用于图片", async () => {
    const policy = (await headersFor("/zh/feed")).get(reportOnly);
    const matches = policy
      ?.split(/;\s*/)
      .filter((part) => part.split(" ").includes("https://mmbiz.qpic.cn"))
      .map((part) => part.split(" ")[0]);
    expect(matches).toEqual(["img-src"]);
  });

  test("按资源类型匹配外部服务，配置 URL 只暴露来源", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public-key@errors.example.test/123",
    );
    vi.stubEnv("R2_PUBLIC_URL", "https://images.example.test/uploads");
    const policy = (await headersFor("/zh/docs")).get(reportOnly);
    const sources = (directive: string) =>
      policy
        ?.split(/;\s*/)
        .find((part) => part.startsWith(`${directive} `))
        ?.split(" ");

    expect(sources("script-src")).toEqual(
      expect.arrayContaining([
        "'self'",
        "'unsafe-inline'",
        "https://www.googletagmanager.com",
        "https://umami.involutionhell.com",
      ]),
    );
    expect(sources("frame-src")).toEqual(
      expect.arrayContaining(["https://giscus.app", "https://*.youtube.com"]),
    );
    expect(sources("connect-src")).toEqual(
      expect.arrayContaining([
        "'self'",
        "https://api.zotero.org",
        "https://*.google-analytics.com",
        "https://umami.involutionhell.com",
        "https://errors.example.test",
        "https://*.r2.cloudflarestorage.com",
      ]),
    );
    expect(sources("img-src")).toEqual(
      expect.arrayContaining([
        "https://github.com",
        "https://*.githubusercontent.com",
        "https://*.r2.dev",
        "https://images.example.test",
      ]),
    );
    expect(policy).not.toContain("public-key");
    expect(policy).not.toContain("/uploads");
  });

  test("忽略无效或非 HTTPS 的服务地址", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "invalid-dsn");
    vi.stubEnv("R2_PUBLIC_URL", "http://images.example.test");

    const policy = (await headersFor("/")).get(reportOnly);
    expect(policy).toContain("default-src 'self'");
    expect(policy).not.toContain("invalid-dsn");
    expect(policy).not.toContain("images.example.test");
  });
});
