import { beforeEach, describe, expect, it, vi } from "vitest";
import * as en from "@/app/rss.en.xml/route";
import * as zh from "@/app/rss.xml/route";

const { getPages, existsSync, readFileSync } = vi.hoisted(() => ({
  getPages: vi.fn(),
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
}));
vi.mock("@/.source", () => ({
  docs: { toFumadocsSource: () => ({ files: [] }) },
}));
vi.mock("@/lib/source", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/source")>()),
  source: { getPages },
}));
vi.mock("node:fs", () => ({ existsSync, readFileSync }));
vi.mock("@/lib/site-url", () => ({ SITE_URL: "https://example.org" }));

function page(path: string, data = {}) {
  return {
    path,
    slugs: ["learn", path.split(".")[0]],
    data: { title: path, ...data },
  };
}

describe("文档 RSS", () => {
  beforeEach(() => {
    existsSync.mockReturnValue(true);
  });

  it("无共享时间表时使用文档更新或发布日期", async () => {
    existsSync.mockReturnValue(false);
    getPages.mockReturnValue([
      page("new.md", { date: "2026-04-01" }),
      page("edited.md", { date: "2025-01-01", updatedAt: "2026-04-02" }),
      page("undated.md"),
    ]);
    const xml = await zh.GET().text();
    expect(xml.match(/<item>/g)).toHaveLength(2);
    expect(xml.indexOf("<title>edited.md</title>")).toBeLessThan(
      xml.indexOf("<title>new.md</title>"),
    );
    expect(xml).not.toContain("undated.md");
  });

  it("兼容题解的旧日期，跳过无效更新时间和空白路由", async () => {
    existsSync.mockReturnValue(false);
    getPages.mockReturnValue([
      page("daily.zh.md", { updatedAt: "invalid", date: "24/3/2025" }),
      page("early.md", { date: "2024.01.01-01:15" }),
      page("empty.md", { date: "2026-01-01", title: " " }),
      { ...page("index.mdx", { date: "2026-01-02" }), slugs: [] },
    ]);
    const xml = await zh.GET().text();
    expect(xml.match(/<item>/g)).toHaveLength(2);
    expect(xml).toContain("<pubDate>Mon, 24 Mar 2025 00:00:00 GMT</pubDate>");
    expect(xml).toContain("<pubDate>Mon, 01 Jan 2024 01:15:00 GMT</pubDate>");
  });

  it.each([
    [zh, "zh", "zh-CN", "rss.xml", "指南.md", "guide.en.mdx"],
    [en, "en", "en", "rss.en.xml", "guide.en.mdx", "指南.md"],
  ] as const)(
    "按语言生成静态订阅，排除回退原文和非公开页 %s",
    async (route, locale, language, file, included, excluded) => {
      const pages = [
        page("指南.md", { date: "2000-01-01" }),
        page("guide.en.mdx"),
        page(`draft-${included}`, { draft: true }),
        page(`hidden-${included}`, { frontmatter: { hidden: true } }),
      ];
      getPages.mockReturnValue(pages);
      readFileSync.mockReturnValue(
        JSON.stringify(
          Object.fromEntries(
            pages.map(({ path }) => [path, "2026-04-19T01:04:44+08:00"]),
          ),
        ),
      );
      const response = route.GET();
      expect(route.dynamic).toBe("force-static");
      expect(getPages).toHaveBeenLastCalledWith(locale);
      expect(response.headers.get("content-type")).toBe(
        "application/rss+xml; charset=utf-8",
      );
      const xml = await response.text();
      expect(xml).toContain(`<language>${language}</language>`);
      expect(xml).toContain(`href="https://example.org/${file}" rel="self"`);
      expect(xml.match(/<item>/g)).toHaveLength(1);
      expect(xml).toContain(`<title>${included}</title>`);
      expect(xml).not.toContain(excluded);
      const slug = encodeURIComponent(included.split(".")[0]);
      const link = `https://example.org/${locale}/docs/learn/${slug}`;
      expect(xml).toContain(`<link>${link}</link>`);
      expect(xml).toContain(`<guid isPermaLink="true">${link}</guid>`);
      expect(xml).toContain("<pubDate>Sat, 18 Apr 2026 17:04:44 GMT</pubDate>");
    },
  );

  it("按实际更新时间降序取前 20 篇，忽略无日期和无效日期", async () => {
    const pages = Array.from({ length: 21 }, (_, i) => page(`${i + 1}.md`));
    getPages.mockReturnValue([
      ...pages,
      page("unknown.md", { date: "2026-04-20" }),
      page("invalid.md"),
    ]);
    const dates = Object.fromEntries(
      pages.map(({ path }, i) => [
        path,
        `2026-03-${String(i + 1).padStart(2, "0")}T00:00:00Z`,
      ]),
    );
    readFileSync.mockReturnValue(
      JSON.stringify({ ...dates, "invalid.md": "bad-date" }),
    );
    const xml = await zh.GET().text();
    const titles = [...xml.matchAll(/<item>\s*<title>(.*?)<\/title>/g)];
    expect(titles.map((match) => match[1])).toEqual(
      pages
        .slice(1)
        .reverse()
        .map((p) => p.data.title),
    );
  });

  it("转义 XML 文本、过滤非法字符并保留 emoji", async () => {
    getPages.mockReturnValue([
      page("a.mdx", { title: "A & B < C\u0000", description: "🚀 ]]> & <x>" }),
    ]);
    readFileSync.mockReturnValue(
      JSON.stringify({ "a.mdx": "2026-03-01T00:00:00Z" }),
    );
    const xml = await zh.GET().text();
    expect(xml).toContain("<title>A &amp; B &lt; C</title>");
    expect(xml).toContain(
      "<description>🚀 ]]&gt; &amp; &lt;x&gt;</description>",
    );
  });
});
