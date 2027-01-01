const MAX_BODY_BYTES = 1024 * 1024;

function allowedOrigin(origin: string, request: Request): boolean {
  if (origin === "https://involutionhell.com") return true;
  if (process.env.NODE_ENV === "production") return false;
  const target = new URL(request.url);
  const host = request.headers.get("host");
  return (
    origin === target.origin &&
    (host === null || host === target.host) &&
    ["http:", "https:"].includes(target.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)
  );
}

// 只取反代写入的最末一项。空值也不能回退到来自客户端的前缀。
export function lastForwardedAddress(headers?: Headers): string {
  const chain = headers?.get("x-forwarded-for") ?? "";
  return chain.slice(chain.lastIndexOf(",") + 1).trim();
}

// MCP 只处理公开搜索，代理和路由入口都限定可见请求头，避免传入站点会话或授权信息。
export function publicMcpHeaders(input: Headers): Headers {
  const headers = new Headers();
  for (const name of [
    "accept",
    "content-type",
    "content-length",
    "mcp-protocol-version",
    "mcp-method",
    "mcp-name",
    "host",
    "origin",
  ]) {
    const value = input.get(name);
    if (value !== null) headers.set(name, value);
  }
  const address = lastForwardedAddress(input);
  if (address) headers.set("x-forwarded-for", address);
  return headers;
}

function publicMcpRequest(request: Request, body: string): Request {
  const headers = publicMcpHeaders(request.headers);
  // 原始字节数已在读取时校验。解码会移除 UTF-8 字节序标记，不能沿用旧长度。
  headers.delete("content-length");
  return new Request(new URL("/api/mcp", request.url), {
    method: request.method,
    headers,
    credentials: "omit",
    signal: request.signal,
    body,
  });
}

class BodyTooLargeError extends Error {}

type McpRouteHandler = (request: Request) => Response | Promise<Response>;

export function withMcpCors(
  handler: McpRouteHandler,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const origin = request.headers.get("origin");
    if (origin !== null && !allowedOrigin(origin, request)) {
      return new Response(null, { status: 403, headers: { Vary: "Origin" } });
    }
    const response = await handler(request);
    const headers = new Headers(response.headers);
    headers.delete("set-cookie");
    headers.delete("www-authenticate");
    headers.delete("access-control-allow-credentials");
    headers.delete("access-control-allow-origin");
    headers.append("vary", "Origin");
    if (origin) headers.set("access-control-allow-origin", origin);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

function jsonRpcError(status: number, code: number, message: string): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    },
    { status },
  );
}

async function readBodyText(request: Request): Promise<string> {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw new BodyTooLargeError();
  }
  if (!request.body) return "";

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let byteLength = 0;
  let text = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    byteLength += value.byteLength;
    if (byteLength > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new BodyTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }

  return text + decoder.decode();
}

export function createMcpPostHandler(
  handler: McpRouteHandler,
): (request: Request) => Promise<Response> {
  return async (request) => {
    let text: string;
    try {
      text = await readBodyText(request);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        return jsonRpcError(413, -32600, "Request body exceeds the 1 MB limit");
      }
      throw error;
    }

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return jsonRpcError(400, -32700, "Parse error");
    }

    if (Array.isArray(body)) {
      return jsonRpcError(400, -32600, "JSON-RPC batches are not supported");
    }

    return handler(publicMcpRequest(request, text));
  };
}
