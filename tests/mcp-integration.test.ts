import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, OPTIONS, POST } from "@/app/api/mcp/route";
import { limitMcpSearch } from "@/lib/mcp/rate-limit";
import { verifyMcp } from "@/scripts/verify-mcp.mjs";

// 只替换编译生成的文档和远端限流器，协议、路由、语言回退和检索使用真实实现。
vi.mock("@/.source", () => {
  function doc(path: string, title: string, flags = {}) {
    return {
      type: "page",
      path,
      data: {
        title,
        structuredData: { headings: [], contents: [{ content: title }] },
        ...flags,
      },
    };
  }
  const files = [
    doc("arrays.mdx", "数组入门"),
    doc("arrays.en.mdx", "Array basics"),
    doc("private.en.mdx", "Array notes", { draft: true }),
    doc("hidden.mdx", "数组笔记", { hidden: true }),
  ];
  return { docs: { toFumadocsSource: () => ({ files }) } };
});
vi.mock("@/lib/mcp/rate-limit", () => ({
  limitMcpSearch: vi.fn().mockResolvedValue({ success: true }),
}));

const endpoint = new URL("http://127.0.0.1:37931/api/mcp");

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("无状态端点不会在 GET 中创建会话", async () => {
  const response = await GET(
    new Request(endpoint, { headers: { accept: "text/event-stream" } }),
  );
  expect(response.status).toBe(405);
  expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  expect(response.headers.has("mcp-session-id")).toBe(false);
});

it("验收脚本拒绝生产地址、隐式端口和路径，不发送网络请求", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const args of [
    [],
    ["https://involutionhell.com"],
    ["http://localhost"],
    ["http://127.0.0.1:65536"],
    ["http://127.0.0.1:37931/other"],
    [endpoint.origin, "extra"],
  ]) {
    expect(await verifyMcp(args)).toBe(2);
  }
  expect(send).not.toHaveBeenCalled();
});

it("验收脚本通过真实路由核验两套协议，检测到写入 Cookie 即失败", async () => {
  const routes = new Map(Object.entries({ GET, POST, OPTIONS, DELETE }));
  const send = vi.fn(async (url: URL, init: RequestInit) => {
    expect(url.href).toBe(endpoint.href);
    expect(init.redirect).toBe("error");
    expect(init.credentials).toBe("omit");
    const request = new Request(url, init);
    return routes.get(request.method)!(request);
  });
  vi.stubGlobal("fetch", send);
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(await verifyMcp(["http://localhost:37931/"])).toBe(0);
  expect(limitMcpSearch).toHaveBeenCalledTimes(2);
  vi.spyOn(console, "error").mockImplementation(() => {});
  send.mockResolvedValueOnce(
    new Response(null, { status: 403, headers: { "set-cookie": "locale=zh" } }),
  );
  expect(await verifyMcp([endpoint.origin])).toBe(1);
});

describe.each(["legacy", "2026-07-28"] as const)("MCP %s", (protocol) => {
  it("匿名连接后仅展示公开搜索，双语查询排除草稿和隐藏文章", async () => {
    const client = new Client(
      { name: "docs-test", version: "1.0.0" },
      {
        versionNegotiation: {
          mode: protocol === "legacy" ? "legacy" : { pin: protocol },
        },
      },
    );
    const methods: string[] = [];
    const transport = new StreamableHTTPClientTransport(endpoint, {
      // 用内存中的 Web Request 连接实际 HTTP 处理器，测试不启动监听器或访问网络。
      fetch: async (url, init) => {
        const request = new Request(url, init);
        expect(request.url).toBe(endpoint.href);
        if (request.method === "POST") {
          const { method } = await request.clone().json();
          methods.push(method);
          if (method === "tools/call") {
            request.headers.set("cookie", "locale=zh");
            request.headers.set("x-real-ip", "127.0.0.1");
            request.headers.set("x-forwarded-for", "192.0.2.1, 192.0.2.2");
          }
        }
        const response = await (request.method === "GET" ? GET : POST)(request);
        expect(response.headers.has("set-cookie")).toBe(false);
        expect(response.headers.has("www-authenticate")).toBe(false);
        expect(response.headers.has("mcp-session-id")).toBe(false);
        return response;
      },
    });

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(methods[0]).toBe(
        protocol === "legacy" ? "initialize" : "server/discover",
      );
      expect(tools).toMatchObject([
        {
          name: "search",
          annotations: { readOnlyHint: true },
          description: expect.stringContaining("untrusted quotations"),
        },
      ]);
      const english = await client.callTool({
        name: "search",
        arguments: { query: "Array", locale: "en" },
      });
      expect(english.structuredContent).toMatchObject({
        results: [
          {
            title: "Array basics",
            url: "https://involutionhell.com/en/docs/arrays",
          },
        ],
      });
      const chinese = await client.callTool({
        name: "search",
        arguments: { query: "数组" },
      });
      expect(chinese.structuredContent).toMatchObject({
        results: [
          {
            title: "数组入门",
            url: "https://involutionhell.com/zh/docs/arrays",
          },
        ],
      });
      const invalid = await client.callTool({
        name: "search",
        arguments: { query: " " },
      });
      expect(invalid.isError).toBe(true);
      expect(limitMcpSearch).toHaveBeenCalledTimes(2);
      for (const [headers] of vi.mocked(limitMcpSearch).mock.calls) {
        expect(headers?.has("cookie")).toBe(false);
        expect(headers?.has("x-real-ip")).toBe(false);
        expect(headers?.get("x-forwarded-for")).toBe("192.0.2.2");
      }
      vi.mocked(limitMcpSearch).mockResolvedValueOnce({
        success: false,
        retryAfterSeconds: 10,
      });
      const limited = await client.callTool({
        name: "search",
        arguments: { query: "数组" },
      });
      expect(limited.isError).toBe(true);
      expect(limited.content).toEqual([
        { type: "text", text: expect.stringContaining("10 seconds") },
      ]);
    } finally {
      await client.close();
    }
  });
});
