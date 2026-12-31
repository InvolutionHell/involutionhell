import { describe, expect, it } from "vitest";

import {
  contributorSkipReason,
  parseDocFrontmatter,
} from "@/scripts/lib/contributor-frontmatter.mjs";

describe("parseDocFrontmatter", () => {
  it("原文的 docId 和 title 去掉首尾空白，保留原始 frontmatter", () => {
    const meta = parseDocFrontmatter(`---
docId: "  doc-1  "
title: "  两数之和 "
draft: false
---
正文里的 translatedFrom: other 不是元数据`);

    expect(meta).toEqual({
      docId: "doc-1",
      title: "两数之和",
      isTranslation: false,
      frontmatter: { docId: "  doc-1  ", title: "  两数之和 ", draft: false },
    });
    expect(contributorSkipReason(meta, "a.mdx")).toBeNull();
  });

  it.each([
    "# 没有 frontmatter",
    '---\ndocId: "  "\ntitle: ""\n---',
    "---\ndocId: 123\ntitle: false\n---",
    "---\ntranslatedFrom: original\n---",
  ])("缺少有效 docId 时优先跳过 %j", (content) => {
    const meta = parseDocFrontmatter(content);
    expect(meta.docId).toBeNull();
    expect(meta.title).toBeNull();
    expect(contributorSkipReason(meta, "a.mdx")).toContain("a.mdx：缺少 docId");
  });

  it.each([
    ['"original"', true],
    ['"  "', true],
    ['""', false],
    ["null", false],
    ["true", false],
  ] as const)("translatedFrom 为 %s 时，isTranslation 为 %s", (value, skip) => {
    const meta = parseDocFrontmatter(
      `---\ndocId: doc-1\ntranslatedFrom: ${value}\n---\n`,
    );
    expect(meta.isTranslation).toBe(skip);
    const reason = contributorSkipReason(meta, "a.en.mdx");
    if (skip) expect(reason).toContain("跳过翻译版：a.en.mdx");
    else expect(reason).toBeNull();
  });

  it("布尔值 frontmatter 回退为空对象，按缺少 docId 处理", () => {
    const meta = parseDocFrontmatter("---\nfalse\n---\n正文");
    expect(meta.frontmatter).toEqual({});
    expect(meta.docId).toBeNull();
    expect(meta.isTranslation).toBe(false);
  });

  it("损坏的 YAML 会抛错，避免静默跳过文档", () => {
    expect(() => parseDocFrontmatter("---\ndocId: [broken\n---\n")).toThrow(
      expect.objectContaining({ name: "YAMLException" }),
    );
  });
});
