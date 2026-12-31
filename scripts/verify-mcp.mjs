import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

function endpointFor(value) {
  const match =
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/?$/.exec(value);
  if (!match || Number(match[2]) > 65535) return null;
  const host = match[1] === "localhost" ? "127.0.0.1" : match[1];
  return new URL(`http://${host}:${match[2]}/api/mcp`);
}

export async function verifyMcp(args) {
  const endpoint = endpointFor(args[0]);
  if (args.length !== 1 || !endpoint) {
    console.error("用法：node scripts/verify-mcp.mjs http://127.0.0.1:<端口>");
    return 2;
  }

  // SDK 的每一次请求都限制在给定的回环端口上，禁止跟随跳转或带入会话。
  const deadline = AbortSignal.timeout(150_000);
  async function request(url, init = {}) {
    assert.equal(String(url), endpoint.href);
    const headers = new Headers(init.headers);
    for (const name of ["cookie", "authorization", "satoken", "x-satoken"]) {
      assert.equal(headers.has(name), false);
    }
    const response = await fetch(endpoint, {
      ...init,
      headers,
      credentials: "omit",
      redirect: "error",
      signal: init.signal ? AbortSignal.any([deadline, init.signal]) : deadline,
    });
    for (const name of [
      "set-cookie",
      "www-authenticate",
      "access-control-allow-credentials",
      "mcp-session-id",
    ]) {
      assert.equal(response.headers.has(name), false);
    }
    const origin = headers.get("origin");
    assert.equal(
      response.headers.get("access-control-allow-origin"),
      origin === "https://involutionhell.com" ? origin : null,
    );
    return response;
  }

  let stage = "来源校验";
  try {
    for (const method of ["GET", "POST", "DELETE", "OPTIONS"]) {
      const response = await request(endpoint, {
        method,
        headers: { origin: "https://example.invalid" },
      });
      await response.body?.cancel();
      assert.equal(response.status, 403);
    }
    const preflight = await request(endpoint, {
      method: "OPTIONS",
      headers: {
        origin: "https://involutionhell.com",
        "access-control-request-method": "POST",
      },
    });
    assert.equal(preflight.status, 204);

    for (const [mode, locale, query] of [
      ["legacy", "zh", "数组"],
      [{ pin: "2026-07-28" }, "en", "array"],
    ]) {
      const client = new Client(
        { name: "ih-local-verification", version: "1.0.0" },
        { versionNegotiation: { mode } },
      );
      try {
        stage = locale === "zh" ? "initialize" : "server/discover";
        await client.connect(
          new StreamableHTTPClientTransport(endpoint, { fetch: request }),
        );
        stage = "只读工具列表";
        const { tools, nextCursor } = await client.listTools();
        assert.equal(nextCursor, undefined);
        assert.deepEqual(
          tools.map((tool) => tool.name),
          ["search"],
        );
        assert.equal(tools[0].annotations?.readOnlyHint, true);
        stage = `${locale} 匿名检索`;
        const result = await client.callTool({
          name: "search",
          arguments: { query, locale, limit: 1 },
        });
        assert.ok(!result.isError);
        const articles = result.structuredContent?.results;
        assert.ok(Array.isArray(articles) && articles.length === 1);
        assert.ok(articles[0].title.trim());
        assert.ok(
          articles[0].url.startsWith(
            `https://involutionhell.com/${locale}/docs/`,
          ),
        );
      } finally {
        await client.close();
      }
    }
    console.log("MCP 来源校验、双协议握手、只读工具和匿名双语检索通过");
    return 0;
  } catch {
    // 避免把服务端响应正文或请求信息输出到 CI。
    console.error(`MCP ${stage}验证失败`);
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await verifyMcp(process.argv.slice(2));
}
