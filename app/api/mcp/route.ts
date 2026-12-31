import { createMcpHandler } from "mcp-handler";
import {
  createMcpPostHandler,
  publicMcpRequest,
  withMcpCors,
} from "@/lib/mcp/request";
import { ARTICLE_NOTICE, registerMcpTools } from "@/lib/mcp/tools";

export const runtime = "nodejs";
export const maxDuration = 60;

const mcpHandler = createMcpHandler(registerMcpTools, {
  serverInfo: { name: "involutionhell", version: "0.1.0" },
  instructions:
    "Search public InvolutionHell documentation in Chinese or English. This service is read-only and requires no credentials. " +
    ARTICLE_NOTICE,
});

export const GET = withMcpCors((request) =>
  mcpHandler(publicMcpRequest(request)),
);
export const POST = withMcpCors(createMcpPostHandler(mcpHandler));

const allowedMethods = "GET, POST, OPTIONS";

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
export const DELETE = withMcpCors(
  () => new Response(null, { status: 405, headers: { Allow: allowedMethods } }),
);
export const HEAD = DELETE;
export const PUT = DELETE;
export const PATCH = DELETE;
