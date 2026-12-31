export const MCP_CLIENT_REGISTRY = [
  { id: "claude-code" },
  { id: "codex" },
  { id: "opencode" },
  { id: "gemini" },
  { id: "cursor" },
  { id: "vscode" },
  { id: "claude-ai" },
  { id: "chatgpt" },
] as const;

export type McpClientId = (typeof MCP_CLIENT_REGISTRY)[number]["id"];

type McpSnippetBlock =
  | {
      id: string;
      kind: "code";
      title: "cli" | "config";
      detail?: string;
      content: string;
    }
  | {
      id: string;
      kind: "message";
      messageKey: "claudeAiSteps" | "chatgptSteps";
      values: { url: string };
    };

function cli(content: string): McpSnippetBlock {
  return { id: "cli", kind: "code", title: "cli", content };
}

function config(detail: string, value: object | string): McpSnippetBlock {
  return {
    id: "config",
    kind: "code",
    title: "config",
    detail,
    content: typeof value === "string" ? value : JSON.stringify(value, null, 2),
  };
}

export function buildMcpClientSnippets(
  client: McpClientId,
  origin = "https://involutionhell.com",
): McpSnippetBlock[] {
  const url = new URL("/api/mcp", new URL(origin).origin).href;
  const http = { type: "http", url };
  switch (client) {
    case "claude-code":
      return [
        cli(`claude mcp add --transport http involutionhell ${url}`),
        config(".mcp.json", { mcpServers: { involutionhell: http } }),
      ];
    case "codex":
      return [
        cli(`codex mcp add involutionhell --url ${url}`),
        config(
          "~/.codex/config.toml",
          `[mcp_servers.involutionhell]\nurl = "${url}"`,
        ),
      ];
    case "opencode":
      return [
        config("opencode.json", {
          $schema: "https://opencode.ai/config.json",
          mcp: { involutionhell: { type: "remote", url, enabled: true } },
        }),
      ];
    case "gemini":
      return [
        cli(`gemini mcp add --transport http involutionhell ${url}`),
        config("~/.gemini/settings.json", {
          mcpServers: { involutionhell: { httpUrl: url } },
        }),
      ];
    case "cursor":
      return [
        config(".cursor/mcp.json", { mcpServers: { involutionhell: { url } } }),
      ];
    case "vscode":
      return [
        config(".vscode/mcp.json", { servers: { involutionhell: http } }),
      ];
    case "claude-ai":
    case "chatgpt":
      return [
        {
          id: "steps",
          kind: "message",
          messageKey: client === "claude-ai" ? "claudeAiSteps" : "chatgptSteps",
          values: { url },
        },
      ];
  }
}
