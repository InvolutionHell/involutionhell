import { describe, expect, it } from "vitest";
import type { AdvancedIndex } from "fumadocs-core/search/server";
import {
  createSearchShard,
  extractSnippet,
  searchShard,
  toAbsoluteSiteUrl,
} from "@/lib/mcp/search-core";

const fixture: AdvancedIndex[] = [
  {
    id: "/docs/algorithms/array",
    title: "数组算法入门",
    description: "从数组的基本操作开始。",
    url: "/docs/algorithms/array",
    structuredData: {
      headings: [{ id: "basics", content: "基础" }],
      contents: [
        {
          heading: "basics",
          content: `${"前置说明".repeat(45)}数组支持按下标访问元素，也常用于双指针算法。${"补充内容".repeat(45)}`,
        },
      ],
    },
  },
  {
    id: "/docs/backend/database",
    title: "数据库基础",
    description: "关系数据库与事务。",
    url: "/docs/backend/database",
    structuredData: {
      headings: [],
      contents: [{ heading: undefined, content: "事务需要满足 ACID。" }],
    },
  },
];

describe("MCP search core", () => {
  it("maps fabricated index hits to article results", async () => {
    const shard = await createSearchShard(fixture, "zh");
    const results = await searchShard(shard, "数组", 1);

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      title: "数组算法入门",
      description: "从数组的基本操作开始。",
      url: "https://involutionhell.com/docs/algorithms/array",
    });
    expect(results[0]?.snippet).toContain("数组");
    expect(results[0]?.snippet.length).toBeLessThan(300);
  });

  it("precomputes normalized text without changing exact-match ranking", async () => {
    const shard = await createSearchShard(fixture, "zh");
    const indexed = shard.pages.get("/docs/algorithms/array");

    expect(indexed?.normalized).toMatchObject({
      title: "数组算法入门",
      description: "从数组的基本操作开始。",
      headings: ["基础"],
    });
    expect(indexed?.normalized.contents[0]).toContain("数组支持按下标访问元素");
    expect((await searchShard(shard, "数组", 2))[0]?.title).toBe(
      "数组算法入门",
    );
  });

  it("extracts a bounded relevant snippet", () => {
    const snippet = extractSnippet(fixture[0]!.structuredData.contents, "数组");
    expect(snippet).toContain("数组");
    expect(snippet.length).toBeLessThan(300);
  });

  it("相邻文档的数字后缀不会和页面内的记录编号冲突", async () => {
    const page = fixture[0]!;
    const next = {
      ...page,
      id: `${page.id}-0`,
      url: `${page.url}-0`,
      title: "数组进阶",
    };
    const shard = await createSearchShard([page, next], "zh");
    const results = await searchShard(shard, "数组", 2);
    expect(results.map((item) => item.url).sort()).toEqual([
      toAbsoluteSiteUrl(page.url),
      toAbsoluteSiteUrl(next.url),
    ]);
  });

  it.each(["//docs/example", "\\\\docs/example", "/\\docs/example"])(
    "保留站内路径并拒绝把 %s 解析成其他主机",
    (path) => {
      expect(toAbsoluteSiteUrl(path)).toBe(
        "https://involutionhell.com/docs/example",
      );
    },
  );

  it("builds absolute site URLs", () => {
    expect(toAbsoluteSiteUrl("docs/example")).toBe(
      "https://involutionhell.com/docs/example",
    );
  });
});
