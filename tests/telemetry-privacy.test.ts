import type { Event } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { sanitizeSpeedVital, sanitizeTelemetry } from "@/lib/telemetry-privacy";

const sensitive = "EXAMPLE_PRIVATE_VALUE";

describe("监控脱敏", () => {
  it.each([
    "/api/browser-session",
    "/auth/login",
    "/api/chat",
    "/api/suggestions",
  ])("%s 的请求体、凭据、Cookie 和 URL 参数不会进入事件", (path) => {
    const url = "https://example.test" + path;
    const event = sanitizeTelemetry({
      request: {
        url: url + "?code=" + sensitive + "#token=" + sensitive,
        data: { apiKey: sensitive },
        cookies: { satoken: sensitive },
        query_string: "code=" + sensitive,
        env: { REMOTE_ADDR: sensitive },
        headers: {
          SatoKen: sensitive,
          "X-SaToken": sensitive,
          authorization: sensitive,
          "SeT-COokie": sensitive,
          "x-middleware-request-satoken": sensitive,
          "User-Agent": sensitive,
          "Content-Type": "application/json; boundary=" + sensitive,
        },
      },
    });
    expect(event.request).toEqual({
      url,
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.stringify(event)).not.toContain(sensitive);
  });

  it("没有请求时也清除用户输入与面包屑，并保留错误类型和脚本定位", () => {
    const filename =
      "https://example.test/_next/static/chunks/page.js?state=" + sensitive;
    const event: Event = {
      message: sensitive,
      logentry: { message: sensitive, params: [sensitive] },
      user: { username: sensitive, email: sensitive, ip_address: sensitive },
      tags: { username: sensitive },
      extra: { chat: sensitive },
      fingerprint: [sensitive],
      breadcrumbs: [
        {
          category: "console",
          message: sensitive,
          data: { arguments: [sensitive] },
        },
        { category: "navigation", data: { from: filename, to: sensitive } },
      ],
      exception: {
        values: [
          {
            type: "TypeError",
            value: sensitive,
            mechanism: {
              type: "onerror",
              handled: false,
              data: { log: sensitive },
            },
            stacktrace: {
              frames: [
                {
                  filename,
                  lineno: 42,
                  colno: 6,
                  vars: { key: sensitive },
                  context_line: sensitive,
                },
                { abs_path: "C:\\Users\\" + sensitive + "\\app.js" },
              ],
            },
          },
        ],
      },
      debug_meta: {
        images: [
          { type: "sourcemap", code_file: filename, debug_id: "example" },
        ],
      },
    };
    const clean = sanitizeTelemetry(event);
    expect(clean.exception?.values?.[0]).toMatchObject({
      type: "TypeError",
      mechanism: { type: "onerror", handled: false },
      stacktrace: {
        frames: [
          { filename: "page.js", lineno: 42, colno: 6 },
          { filename: "app.js" },
        ],
      },
    });
    expect(clean.debug_meta?.images?.[0].code_file).toBe("page.js");
    expect(JSON.stringify(clean)).not.toContain(sensitive);
    expect(event.exception?.values?.[0].value).toBe(sensitive);
  });

  it("清理 Next.js 错误路径中的用户名、登录参数及 URL 内凭据", () => {
    const path =
      "/en/u/" + sensitive + "/posts/" + sensitive + "?code=" + sensitive;
    const clean = sanitizeTelemetry({
      request: {
        method: "GET",
        url: "https://name:" + sensitive + "@example.test" + path,
      },
      transaction: "GET " + path,
      contexts: {
        nextjs: {
          request_path: path,
          router_path: "/[locale]/u/[username]/posts/[slug]",
        },
        response: { status_code: 403, headers: { "set-cookie": sensitive } },
        custom: { input: sensitive },
      },
    });
    expect(clean.request?.url).toBe(
      "https://example.test/en/u/[username]/posts/[id]",
    );
    expect(clean.transaction).toBe("GET /en/u/[username]/posts/[id]");
    expect(clean.contexts?.nextjs).toEqual({
      request_path: "/en/u/[username]/posts/[id]",
      router_path: "/[locale]/u/[username]/posts/[slug]",
    });
    expect(clean.contexts?.response?.status_code).toBe(403);
    expect(JSON.stringify(clean)).not.toContain(sensitive);
  });

  it("性能事件及动态采样头只保留匿名链路、采样率和耗时", () => {
    const trace = {
      trace_id: "a".repeat(32),
      span_id: "b".repeat(16),
      op: "http.server",
    };
    const transaction = "POST /api/chat?token=" + sensitive;
    const sample = {
      trace_id: trace.trace_id,
      sample_rate: "0.1",
      sampled: "true",
    };
    const clean = sanitizeTelemetry({
      type: "transaction",
      transaction,
      contexts: {
        trace: {
          ...trace,
          data: { url: sensitive },
          tags: { user: sensitive },
        },
      },
      spans: [
        {
          ...trace,
          start_timestamp: 10,
          timestamp: 12,
          data: { "http.url": sensitive },
          description: sensitive,
        },
      ],
      sdkProcessingMetadata: {
        normalizedRequest: { url: sensitive },
        ipAddress: sensitive,
        spanCountBeforeProcessing: 1,
        dynamicSamplingContext: {
          ...sample,
          transaction,
          user_segment: sensitive,
        },
      },
    });
    expect(clean.type).toBe("transaction");
    expect(clean.transaction).toBe("POST /api/chat");
    expect(clean.contexts?.trace).toEqual(trace);
    expect(clean.spans).toEqual([
      { ...trace, start_timestamp: 10, timestamp: 12, data: {} },
    ]);
    expect(clean.sdkProcessingMetadata).toEqual({
      spanCountBeforeProcessing: 1,
      dynamicSamplingContext: sample,
    });
    expect(JSON.stringify(clean)).not.toContain(sensitive);
  });
});

describe("性能指标", () => {
  const origin = "https://example.test";
  it.each([
    "/login",
    "/zh/settings",
    "/zh/charity",
    "/en/charity/",
    "/charity",
    "/en/sso/authorize?code=example",
    "/zh/admin/users",
    "https://other.invalid/docs",
    "https://user:pass@example.test/",
    "http://[",
  ])("拒绝敏感或无法确认来源的事件 %s", (url) => {
    expect(sanitizeSpeedVital({ type: "vital", url }, origin)).toBeNull();
  });

  it("只保留同源脱敏路径，不沿用原始路由、动态参数、查询或片段", () => {
    const result = sanitizeSpeedVital(
      {
        type: "vital",
        url: origin + "/en/u/secret?code=private#token=value",
        route: "/en/u/secret",
      },
      origin,
    );
    expect(result).toEqual({
      type: "vital",
      url: origin + "/en/u/[username]",
      route: "/en/u/[username]",
    });
  });
});
