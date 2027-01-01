import { describe, expect, it, vi } from "vitest";
import { isDraftOrHidden } from "@/lib/doc-entry";
import { getDocNeighbours } from "@/lib/doc-navigation";
import { source } from "@/lib/source";

// Vitest 不编译 MDX。用仓库内的真实路径和元数据构造输入，保留实际语言解析、拼音转换和目录排序。
vi.mock("@/.source", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { default: matter } = await import("gray-matter");
  const files = readdirSync("content/docs", {
    recursive: true,
    encoding: "utf8",
  })
    .filter((path) => /\.mdx?$/.test(path))
    .map((path) => ({
      type: "page",
      path: path.replaceAll("\\", "/"),
      data: matter(readFileSync(`content/docs/${path}`, "utf8")).data,
    }));
  files.push(
    { type: "page", path: "fixture/a.mdx", data: { title: "仅中文" } },
    {
      type: "page",
      path: "fixture/b.mdx",
      data: { title: "草稿", draft: true },
    },
    {
      type: "page",
      path: "fixture/c.en.mdx",
      data: { title: "Hidden", hidden: true },
    },
    { type: "page", path: "fixture/d.mdx", data: { title: "双语" } },
    { type: "page", path: "fixture/d.en.mdx", data: { title: "Translated" } },
    {
      type: "meta",
      path: "fixture/meta.json",
      data: {
        pages: ["a", "[External](https://example.test)", "a", "b", "c", "d"],
      },
    },
  );
  return { docs: { toFumadocsSource: () => ({ files }) } };
});

describe("文档前后篇", () => {
  it.each(["zh", "en"] as const)(
    "%s 路由能从首篇无重复地翻到末篇，且反向链接一致",
    (locale) => {
      const pages = source
        .getPages(locale)
        .filter((page) => !isDraftOrHidden(page));
      const routes = new Set(pages.map((page) => page.url));
      const starts = pages.filter(
        (page) => !getDocNeighbours(locale, page.url).previous,
      );
      expect(starts).toHaveLength(1);
      let url: string | undefined = starts[0].url;
      let previous: string | undefined;
      while (url) {
        expect(url.startsWith(`/${locale}/docs/`)).toBe(true);
        expect(routes.delete(url), url).toBe(true);
        const neighbours = getDocNeighbours(locale, url);
        expect(neighbours.previous?.url).toBe(previous);
        previous = url;
        url = neighbours.next?.url;
      }
      expect([...routes]).toEqual([]);
    },
  );

  it.each([
    ["zh", "双语"],
    ["en", "Translated"],
  ] as const)(
    "回退原文仍按 %s 目录翻篇，排除外链、草稿、隐藏和重复项",
    (locale, title) => {
      const current = source.getPage(["fixture", "a"], locale)!;
      expect(current.path).toBe("fixture/a.mdx");
      expect(getDocNeighbours(locale, current.url).next).toMatchObject({
        url: `/${locale}/docs/fixture/d`,
        name: title,
      });
    },
  );
});
