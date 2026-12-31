import { describe, expect, it } from "vitest";
import { sanitizeTelemetry } from "@/lib/telemetry-privacy";

describe("监控脱敏", () => {
  it.each([
    "/api/browser-session",
    "/auth/login",
    "/api/chat",
    "/api/suggestions",
  ])("%s 的请求体、凭据、Cookie 和 URL 参数不会进入事件", (path) => {
    const url = "https://example.test" + path;
    const sensitive = "EXAMPLE_PRIVATE_VALUE";
    const event = sanitizeTelemetry({
      request: {
        url: url + "?code=" + sensitive + "#token=" + sensitive,
        data: { apiKey: sensitive },
        cookies: { satoken: sensitive },
        query_string: "code=" + sensitive,
        headers: {
          SatoKen: sensitive,
          "X-SaToken": sensitive,
          authorization: sensitive,
          "SeT-COokie": sensitive,
          "x-middleware-request-satoken": sensitive,
          "Content-Type": "application/json",
        },
      },
    });
    expect(event.request).toEqual({
      url,
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.stringify(event)).not.toContain(sensitive);
  });
});
