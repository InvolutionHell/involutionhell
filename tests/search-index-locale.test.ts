import { describe, expect, it, vi } from "vitest";
import {
  GET as englishIndex,
  dynamic as englishMode,
} from "@/app/search.en.json/route";
import {
  GET as chineseIndex,
  dynamic as chineseMode,
} from "@/app/search.zh.json/route";
import { isEnglishPage } from "@/lib/search-index";
import { source } from "@/lib/source";

// 只替换 MDX 编译产物，直接执行路由使用的真实 Fumadocs 语言回退和 Orama 序列化。
vi.mock("@/.source", () => {
  function doc(path: string, title: string, data = {}) {
    return {
      type: "page",
      path,
      data: {
        title,
        structuredData: { headings: [], contents: [{ content: title }] },
        ...data,
      },
    };
  }
  const files = [
    doc("intro.mdx", "中文原文"),
    doc("guide/index.mdx", "中文指南"),
    doc("guide/index.en.mdx", "English guide"),
    doc("English Only.en.md", "English only"),
    doc("legacy.md", "Legacy", { lang: "en" }),
    doc("draft.en.md", "Draft", { draft: true }),
    doc("hidden.md", "隐藏", { frontmatter: { hidden: true } }),
  ];
  return { docs: { toFumadocsSource: () => ({ files }) } };
});

async function indexedPages(get: () => Promise<Response>) {
  const response = await get();
  expect(response.ok).toBe(true);
  const payload = await response.json();
  expect(payload.type).toBe("advanced");
  const entries: { type: string; url: string; content: string }[] =
    Object.values(payload.docs.docs);
  return Object.fromEntries(
    entries
      .filter((entry) => entry.type === "page")
      .map(({ url, content }) => [url, content]),
  );
}

it("英文静态索引包含译文和仅英文页，回退中文仍能通过英文路由访问", async () => {
  expect(englishMode).toBe("force-static");
  expect(source.getPage(["intro"], "en")?.path).toBe("intro.mdx");
  expect(await indexedPages(englishIndex)).toEqual({
    "/en/docs/guide": "English guide",
    "/en/docs/English%20Only": "English only",
    "/en/docs/legacy": "Legacy",
  });
});

it("中文静态索引保留原文，两份公开索引均排除草稿和隐藏页", async () => {
  expect(chineseMode).toBe("force-static");
  expect(await indexedPages(chineseIndex)).toEqual({
    "/zh/docs/intro": "中文原文",
    "/zh/docs/guide": "中文指南",
  });
});

describe("search index locale classification", () => {
  it("classifies English source filenames even without lang frontmatter", () => {
    expect(
      isEnglishPage({
        path: "learn/cs/data-structures/array/index.en.mdx",
        data: {},
      }),
    ).toBe(true);
    expect(isEnglishPage({ path: "career/example.en.md", data: {} })).toBe(
      true,
    );
    expect(isEnglishPage({ path: "career/example.md", data: {} })).toBe(false);
  });

  it("retains explicit lang frontmatter classification", () => {
    expect(
      isEnglishPage({ path: "career/legacy.mdx", data: { lang: "en" } }),
    ).toBe(true);
  });
});
