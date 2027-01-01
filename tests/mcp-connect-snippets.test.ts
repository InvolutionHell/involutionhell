import { describe, expect, it } from "vitest";
import {
  buildMcpClientSnippets,
  MCP_CLIENT_REGISTRY,
} from "@/lib/mcp/connect-snippets";
import zh from "@/messages/zh.json";
import en from "@/messages/en.json";

describe("公开搜索连接配置", () => {
  it.each(MCP_CLIENT_REGISTRY)(
    "客户端 $id 仅接收当前站点的公开端点",
    ({ id }) => {
      const blocks = buildMcpClientSnippets(id, "http://localhost:3000");
      const rendered = JSON.stringify(blocks);
      expect(rendered).toContain("http://localhost:3000/api/mcp");
      expect(rendered).not.toMatch(
        /authorization|cookie|token|bearer|publish|password/i,
      );
      for (const locale of [zh, en]) {
        expect(locale.mcpConnect.clients[id]).toBeTruthy();
        for (const block of blocks) {
          if (block.kind === "message") {
            expect(locale.mcpConnect.messages[block.messageKey]).toContain(
              "{url}",
            );
          } else {
            expect(locale.mcpConnect.blocks[block.title]).toBeTruthy();
          }
        }
      }
    },
  );

  it.each(["null", "file:///local", "data:text/plain,example"])(
    "来源 %s 不具备 HTTP 地址时回退到公开站点",
    (origin) => {
      expect(buildMcpClientSnippets("codex", origin)).toEqual(
        buildMcpClientSnippets("codex"),
      );
    },
  );

  it("不同客户端的配置字段保持各自约定", () => {
    const url = "https://involutionhell.com/api/mcp";
    for (const [id, key, detail] of [
      ["claude-code", "mcpServers", { type: "http", url }],
      ["cursor", "mcpServers", { url }],
      ["gemini", "mcpServers", { httpUrl: url }],
      ["vscode", "servers", { type: "http", url }],
      ["opencode", "mcp", { type: "remote", url, enabled: true }],
    ] as const) {
      const block = buildMcpClientSnippets(id).find(
        (block) => block.id === "config",
      );
      if (!block || block.kind !== "code") throw new Error("缺少配置");
      expect(JSON.parse(block.content)[key].involutionhell).toEqual(detail);
    }
    expect(buildMcpClientSnippets("codex")).toMatchObject([
      { content: `codex mcp add involutionhell --url ${url}` },
      { content: `[mcp_servers.involutionhell]\nurl = "${url}"` },
    ]);
  });
});
