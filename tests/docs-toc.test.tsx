import { TOCItems, TOCProvider } from "fumadocs-ui/components/layout/toc";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formatDocsToc } from "@/lib/docs-toc";
import { DocsPage } from "@/app/components/docs/DocsPage";

function headings(...depths: number[]) {
  return depths.map((depth, i) => ({
    depth,
    title: `标题 ${i}`,
    url: `#h-${i}`,
  }));
}

describe("formatDocsToc", () => {
  it("按实际父子关系编号，跳级不补零，返回上级时重置子节", () => {
    const toc = headings(2, 3, 4, 4, 3, 2, 5, 3);
    const numbers = formatDocsToc(toc).map(
      ({ title }) =>
        renderToStaticMarkup(title).match(
          /aria-hidden="true"[^>]*>([\d.]+)/,
        )?.[1],
    );
    expect(numbers).toEqual([
      "1",
      "1.1",
      "1.1.1",
      "1.1.2",
      "1.2",
      "2",
      "2.1",
      "2.2",
    ]);
  });

  it("保留 Fumadocs 锚点和富文本标题，辅助技术忽略自动编号", () => {
    const title = (
      <>
        使用 <code>git</code>
      </>
    );
    const toc = [...headings(3), { depth: 4, url: "#使用-git", title }];
    const html = renderToStaticMarkup(
      <TOCProvider toc={formatDocsToc(toc)}>
        <TOCItems />
      </TOCProvider>,
    );
    expect(html).toContain('href="#使用-git"');
    expect(html).toMatch(
      /aria-hidden="true"[^>]*>1\.1<\/span>使用 <code>git<\/code>/,
    );
    expect(toc[1].title).toBe(title);
  });

  it.each([
    "1. 概述",
    "一、概述",
    "1.2 Overview",
    "一.什么是图床？",
    "（二）配置",
    "第十章 介绍",
    "1) Overview",
  ])("已有 %s 时只突出顶层标题", (text) => {
    const toc = [
      ...headings(2),
      {
        depth: 3,
        url: "#intro",
        title: (
          <>
            {text} <code>API</code>
          </>
        ),
      },
    ];
    const [parent, child] = formatDocsToc(toc).map(({ title }) =>
      renderToStaticMarkup(title),
    );
    expect(parent).toContain("font-semibold");
    expect(child).toContain(text);
    expect(child).not.toContain("font-semibold");
    expect(parent + child).not.toContain("aria-hidden");
  });

  it("手写序号可以跨富文本节点，编号不会改变跳转锚点", () => {
    const toc = headings(2, 3);
    const title = (
      <>
        {" "}
        <strong>{1}</strong>. <code>API</code>
      </>
    );
    const [root, child] = formatDocsToc([{ ...toc[0], title }, toc[1]]);
    expect(renderToStaticMarkup(root.title)).not.toContain("aria-hidden");
    expect(renderToStaticMarkup(child.title)).not.toContain("aria-hidden");
    expect(child.url).toBe("#h-1");
  });

  it.each(["zh", "en"])(
    "目录装饰保留 %s 页的前后篇、正文和原始锚点",
    (locale) => {
      const toc = headings(2, 3);
      const footer = {
        items: { next: { url: `/${locale}/docs/guide/next`, name: "Next" } },
      };
      const page = DocsPage({ toc, footer, children: "正文" });
      expect(page.props.footer).toBe(footer);
      expect(page.props.children).toBe("正文");
      expect(page.props.toc[1].url).toBe("#h-1");
      expect(renderToStaticMarkup(page.props.toc[1].title)).toContain("1.1");
      expect(toc[1].title).toBe("标题 1");
    },
  );

  it("空目录和单层目录保持原样", () => {
    expect(formatDocsToc([])).toEqual([]);
    const flat = headings(3, 3);
    expect(formatDocsToc(flat)).toBe(flat);
  });
});
