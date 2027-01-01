import { createMcpHandler } from "mcp-handler";
import { createMcpPostHandler, withMcpCors } from "@/lib/mcp/request";
import { ARTICLE_NOTICE, registerMcpTools } from "@/lib/mcp/tools";

export const runtime = "nodejs";
export const maxDuration = 60;

const mcpHandler = createMcpHandler(registerMcpTools, {
  serverInfo: { name: "involutionhell", version: "0.1.0" },
  instructions:
    "Search public InvolutionHell documentation in Chinese or English. This service is read-only and requires no credentials. " +
    ARTICLE_NOTICE,
});

export const POST = withMcpCors(createMcpPostHandler(mcpHandler));

const allowedMethods = "POST, OPTIONS";

export const OPTIONS = withMcpCors(
  () =>
    new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Methods": allowedMethods,
        "Access-Control-Allow-Headers":
          "content-type, accept, mcp-protocol-version, mcp-method, mcp-name",
        "Access-Control-Max-Age": "86400",
      },
    }),
);

// 不支持的方法也先检查来源，避免框架直接返回 405 跳过校验。
const methodNotAllowed = withMcpCors(
  () => new Response(null, { status: 405, headers: { Allow: allowedMethods } }),
);
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
