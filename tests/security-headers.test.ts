import type { NextConfig } from "next";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import nextConfig from "../next.config.mjs";
import { verifySecurityHeaders } from "../scripts/verify-security-headers.mjs";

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

    // 保持最小来源范围，避免用宽泛例外掩盖浏览器的报告。
    expect(sources("script-src")).not.toContain("'unsafe-eval'");
    for (const name of ["script-src", "img-src", "connect-src"]) {
      const origins = sources(name);
      expect(origins).not.toContain("*");
      expect(origins).not.toContain("https:");
      expect(origins).not.toContain("https://*.google.com");
      expect(origins?.join(" ")).not.toMatch(
        /doubleclick\.net|googlesyndication\.com/,
      );
    }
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

describe("构建后的响应头验收", () => {
  const local = "http://127.0.0.1:3471";
  const production = "https://involutionhell.com";
  const version = "a".repeat(40);
  const revision = "X-IH-Revision";

  // 用实际 Next 配置产生离线样例，所有请求均由替身处理。
  async function page(input: string) {
    const headers = await headersFor(new URL(input).pathname);
    headers.set("content-type", "text/html; charset=utf-8");
    return new Response(null, { headers });
  }

  beforeEach(() => {
    vi.stubEnv("IH_BUILD_SHA", version);
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "b".repeat(40));
    vi.stubGlobal("fetch", vi.fn(page));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("只向七个公开页面发无凭据 HEAD，版本与待验提交完全匹配", async () => {
    expect(await verifySecurityHeaders([production], version)).toBe(0);
    expect(vi.mocked(fetch).mock.calls).toEqual(
      [
        "/zh",
        "/en",
        "/zh/feed",
        "/en/docs",
        "/zh/editor",
        "/zh/sso/authorize",
        "/en/sso/authorize",
      ].map((path) => [
        production + path,
        {
          method: "HEAD",
          credentials: "omit",
          redirect: "manual",
          signal: expect.any(AbortSignal),
        },
      ]),
    );
  });

  test("兼容托管构建，不向客户端传递未验证的版本值", async () => {
    vi.stubEnv("IH_BUILD_SHA", undefined);
    expect((await headersFor("/en")).get(revision)).toBe("b".repeat(40));
    vi.stubEnv("IH_BUILD_SHA", "非提交号");
    expect((await headersFor("/en")).has(revision)).toBe(false);
    expect(await verifySecurityHeaders([local], version)).toBe(1);
    expect(await verifySecurityHeaders([local], undefined)).toBe(0);
  });

  test("仅允许单次同源补尾斜线，拒绝其余跳转且不输出目标参数", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.redirect(local + "/zh/", 308),
    );
    expect(await verifySecurityHeaders([local], version)).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(8);
    for (const url of [
      "https://other.test/zh/",
      local + "/login?key=example",
    ]) {
      vi.mocked(fetch)
        .mockClear()
        .mockResolvedValueOnce(Response.redirect(url));
      expect(await verifySecurityHeaders([local], version)).toBe(1);
      expect(fetch).toHaveBeenCalledTimes(7);
    }
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain(
      "key=example",
    );
  });

  test("拒绝非指定目标、认证信息、额外参数和缩略提交号", async () => {
    for (const url of [
      production + ".example",
      "http://involutionhell.com",
      "http://user@127.0.0.1:3471",
      local + "/api",
      local + "?token=example",
    ]) {
      expect(await verifySecurityHeaders([url], undefined)).toBe(2);
    }
    expect(await verifySecurityHeaders([local], version.slice(0, 12))).toBe(2);
    expect(await verifySecurityHeaders([local, local], undefined)).toBe(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  test.each([
    ["X-Frame-Options", "DENY"],
    ["X-Content-Type-Options", ""],
    ["Referrer-Policy", "unsafe-url"],
    ["Permissions-Policy", "camera=()"],
    ["Strict-Transport-Security", "max-age=0"],
    [reportOnly, "default-src 'self'"],
    ["Content-Security-Policy", "default-src 'self'"],
    ["Reporting-Endpoints", 'csp="https://other.test/report"'],
    [revision, "c".repeat(40)],
  ])("检测单页头部偏差 %s", async (key, value) => {
    const response = await page(local + "/zh");
    response.headers.set(key, value);
    vi.mocked(fetch).mockResolvedValueOnce(response);
    expect(await verifySecurityHeaders([local], undefined)).toBe(1);
  });

  test.each(["zh", "en"])("检测 %s 授权页缺失强制保护", async (locale) => {
    vi.stubGlobal("fetch", async (input: string) => {
      const response = await page(input);
      if (input.endsWith(`/${locale}/sso/authorize`))
        response.headers.delete("Content-Security-Policy");
      return response;
    });
    expect(await verifySecurityHeaders([local], version)).toBe(1);
  });

  test("页面不可达或错误响应均失败，不泄露原始异常", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("example-secret"));
    const { headers } = await page(local + "/en");
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, { headers, status: 503 }),
    );
    expect(await verifySecurityHeaders([local], version)).toBe(1);
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining("HTTP 503"),
    );
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain(
      "example-secret",
    );
  });
});
