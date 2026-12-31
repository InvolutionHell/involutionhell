import { describe, expect, it } from "vitest";

import {
  buildLeetcodeSlugMap,
  convertSlugToPinyin,
  leetcodeCanonicalUrl,
} from "@/lib/leetcode-slug";

describe("convertSlugToPinyin", () => {
  it.each([
    ["两数之和", "liang-shu-zhi-he"],
    [encodeURIComponent("环形链表II"), "huan-xing-lian-biao-ii"],
    ["[146]LRU 缓存_translated", "146lru-huan-cun-translated"],
    ["【算法】C++ / JS & 2.0!", "suan-fa-cjs20"],
    ["liang-shu-zhi-he", "liang-shu-zhi-he"],
    ["LRU%20Cache_v2", "LRU%20Cache_v2"],
  ])("转换 %s，重复转换结果不变", (input, expected) => {
    const slug = convertSlugToPinyin(input);
    expect(slug).toBe(expected);
    expect(convertSlugToPinyin(slug)).toBe(slug);
  });
});

describe("buildLeetcodeSlugMap", () => {
  it("按题号优先取第一个英文文件名，无匹配时回退到中文拼音页", () => {
    const map = buildLeetcodeSlugMap([
      "[146]LRU 缓存_translated.zh.md",
      "146-lru-cache.EN.MDX",
      "146-duplicate.md",
      "剑指 Offer II 021. 删除链表.mdx",
      "sword-offer-ii-021-remove-node.en.md",
      "46-permutations.en.md",
      "42. 接雨水.md",
      "数组.zh.mdx",
      "42_translated.md",
      "index.mdx",
      "42-ignore.json",
      "忽略.png",
    ]);

    expect(map).toEqual({
      byName: {
        "[146]LRU 缓存_translated":
          "/en/docs/career/interview-prep/leetcode/146-lru-cache",
        "剑指 Offer II 021. 删除链表":
          "/en/docs/career/interview-prep/leetcode/sword-offer-ii-021-remove-node",
        "42. 接雨水": "/zh/docs/career/interview-prep/leetcode/42-jie-yu-shui",
        数组: "/zh/docs/career/interview-prep/leetcode/shu-zu",
      },
      byNumber: {
        "146": "/en/docs/career/interview-prep/leetcode/146-lru-cache",
        "021":
          "/en/docs/career/interview-prep/leetcode/sword-offer-ii-021-remove-node",
        "46": "/en/docs/career/interview-prep/leetcode/46-permutations",
      },
    });
  });

  it("index 指向目录根", () => {
    expect(leetcodeCanonicalUrl("index", new Map())).toBe(
      "/zh/docs/career/interview-prep/leetcode",
    );
  });
});
