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
    expect(sources("frame-src")).toContain("https://giscus.app");
    expect(sources("connect-src")).toEqual(
      expect.arrayContaining([
        "'self'",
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
