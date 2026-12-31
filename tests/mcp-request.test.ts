import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  DELETE,
  GET,
  HEAD,
  OPTIONS,
  PATCH,
  POST,
  PUT,
} from "@/app/api/mcp/route";
import { proxy } from "@/proxy";
import { createMcpPostHandler } from "@/lib/mcp/request";

// 只观察交给协议处理器的请求，不启动服务或访问网络。
vi.mock("mcp-handler", () => ({
  createMcpHandler: () => (request: Request) =>
    Response.json(
      {
        url: request.url,
        credentials: request.credentials,
        headers: Object.fromEntries(request.headers),
      },
      {
        headers: {
          "set-cookie": "fixture=1",
          "access-control-allow-credentials": "true",
          "access-control-allow-origin": "*",
        },
      },
    ),
}));

const endpoint = "https://example.test/api/mcp";
const site = "https://involutionhell.com";
const headers = {
  accept: "application/json",
  "content-type": "application/json",
  "mcp-protocol-version": "2025-06-18",
  "mcp-method": "tools/call",
  "mcp-name": "search",
  cookie: "locale=zh",
  satoken: "fixture",
  "x-satoken": "fixture",
  authorization: "fixture",
  "x-ih-session": "1",
  "x-real-ip": "192.0.2.1",
  "x-forwarded-for": "192.0.2.2, 192.0.2.3",
};

function post(body: string, headers?: HeadersInit): Request {
  return new Request(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

describe("MCP request boundary", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it("仅对明确允许的来源返回预检响应", async () => {
    const response = await OPTIONS(
      new Request(endpoint, { method: "OPTIONS", headers: { origin: site } }),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(site);
    expect(response.headers.get("vary")).toContain("Origin");
    expect(response.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, OPTIONS",
    );
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type, accept, mcp-protocol-version, mcp-method, mcp-name",
    );
    expect(response.headers.get("access-control-max-age")).toBe("86400");
  });

  it.each(Object.entries({ GET, POST, OPTIONS, DELETE, HEAD, PUT, PATCH }))(
    "%s 在请求体解析前拒绝不受信任的来源",
    async (method, handle) => {
      for (const origin of ["https://example.test", "null", "", site + "/"]) {
        const response = await handle(
          new Request(endpoint, { method, headers: { origin } }),
        );
        expect(response.status).toBe(403);
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
      }
    },
  );

  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://[::1]:4000",
  ])("仅开发环境接受同源回环地址 %s", async (origin) => {
    vi.stubEnv("NODE_ENV", "development");
    const local = (headers: HeadersInit) =>
      new Request(origin + "/api/mcp", { method: "OPTIONS", headers });
    const response = await OPTIONS(local({ origin }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    expect(
      (await OPTIONS(local({ origin: "http://localhost:8080" }))).status,
    ).toBe(403);
    expect(
      (await OPTIONS(local({ origin, host: "example.test" }))).status,
    ).toBe(403);
    vi.stubEnv("NODE_ENV", "production");
    expect((await OPTIONS(local({ origin }))).status).toBe(403);
    expect((await OPTIONS(local({ origin: site }))).status).toBe(204);
    expect((await OPTIONS(local({}))).status).toBe(204);
  });

  it("returns a JSON-RPC parse error without invoking the handler", async () => {
    const handler = vi.fn(() => Response.json({ ok: true }));
    const response = await createMcpPostHandler(handler)(post("{oops"));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32700 },
      id: null,
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("adds CORS headers to parse errors", async () => {
    const response = await POST(post("{oops", { origin: site }));

    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBe(site);
  });

  it("代理在进入站点会话桥之前将 MCP 限为匿名请求", () => {
    const response = proxy(new NextRequest(endpoint, { headers }));
    expect(response.headers.get("x-middleware-request-accept")).toBe(
      headers.accept,
    );
    expect(response.headers.get("x-middleware-request-x-forwarded-for")).toBe(
      "192.0.2.3",
    );
    for (const name of [
      "cookie",
      "authorization",
      "satoken",
      "x-satoken",
      "x-ih-session",
      "x-real-ip",
    ]) {
      expect(response.headers.has("x-middleware-request-" + name)).toBe(false);
    }
  });

  it.each(["GET", "POST"])(
    "%s 在路由层再次隔离账号，响应不包含会话设置",
    async (method) => {
      const request = new Request(endpoint + "?from=docs", {
        method,
        headers,
        body:
          method === "POST"
            ? JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
            : undefined,
      });
      const response = await (method === "GET" ? GET : POST)(request);
      expect(await response.json()).toEqual({
        url: endpoint,
        credentials: "omit",
        headers: {
          accept: headers.accept,
          "content-type": "application/json",
          "mcp-protocol-version": "2025-06-18",
          "mcp-method": "tools/call",
          "mcp-name": "search",
          "x-forwarded-for": "192.0.2.3",
        },
      });
      expect(response.headers.has("set-cookie")).toBe(false);
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      expect(response.headers.has("access-control-allow-credentials")).toBe(
        false,
      );
    },
  );

  it("rejects JSON-RPC batches", async () => {
    const handler = vi.fn(() => Response.json({ ok: true }));
    const response = await createMcpPostHandler(handler)(post("[]"));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: -32600 },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects request bodies larger than 1 MB", async () => {
    const handler = vi.fn(() => Response.json({ ok: true }));
    const response = await createMcpPostHandler(handler)(
      post(JSON.stringify({ value: "x".repeat(1024 * 1024) })),
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      error: { code: -32600 },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("只传递重建后的匿名请求，保留协议消息正文", async () => {
    const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
    const handler = vi.fn(async (request: Request) =>
      Response.json({ text: await request.text() }),
    );
    const response = await createMcpPostHandler(handler)(post(body));

    expect(handler).toHaveBeenCalledExactlyOnceWith(expect.any(Request));
    expect(await response.json()).toEqual({ text: body });
  });
});
