import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  WORK_TEMPLATE,
  WORK_TOPICS,
  buildWorkEditUrl,
  buildWorkSubmitUrl,
  countWorksByTopic,
  filterWorksByTopic,
  isWorkTopic,
  sortWorks,
  toIsoDay,
  type WorkSummary,
} from "@/lib/works";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";

function work(overrides: Partial<WorkSummary> = {}): WorkSummary {
  return {
    slug: "demo",
    title: "Demo",
    description: "desc",
    author: "someone",
    date: "2026-12-01",
    topics: ["agent"],
    tools: [],
    sample: false,
    ...overrides,
  };
}

describe("works helpers", () => {
  it("真实作品排在示例前面，同类按日期倒序", () => {
    const sorted = sortWorks([
      work({ slug: "sample-new", sample: true, date: "2026-12-30" }),
      work({ slug: "old", date: "2026-01-01" }),
      work({ slug: "new", date: "2026-12-01" }),
    ]);
    expect(sorted.map((w) => w.slug)).toEqual(["new", "old", "sample-new"]);
  });

  it("按话题筛选，null 表示全部", () => {
    const list = [
      work({ slug: "a", topics: ["agent", "testing"] }),
      work({ slug: "b", topics: ["deploy"] }),
    ];
    expect(filterWorksByTopic(list, "testing").map((w) => w.slug)).toEqual([
      "a",
    ]);
    expect(filterWorksByTopic(list, null)).toHaveLength(2);
  });

  it("话题计数覆盖全部话题，重复话题只算一次", () => {
    const counts = countWorksByTopic([
      work({ topics: ["agent", "agent"] }),
      work({ topics: ["agent", "game"] }),
    ]);
    expect(counts.agent).toBe(2);
    expect(counts.game).toBe(1);
    expect(Object.keys(counts).sort()).toEqual([...WORK_TOPICS].sort());
  });

  it("isWorkTopic 只认白名单", () => {
    expect(isWorkTopic("agent")).toBe(true);
    expect(isWorkTopic("Agent")).toBe(false);
    expect(isWorkTopic(undefined)).toBe(false);
  });

  it("toIsoDay 兼容 YAML 解析出的 Date 和字符串", () => {
    expect(toIsoDay(new Date("2026-12-12T00:00:00Z"))).toBe("2026-12-12");
    expect(toIsoDay("2026-03-04")).toBe("2026-03-04");
    expect(toIsoDay("not a date")).toBe("not a date");
  });

  it("编辑链接指向 content/works 并编码中文文件名", () => {
    expect(buildWorkEditUrl("我的作品.mdx")).toBe(
      "https://github.com/InvolutionHell/involutionhell/edit/main/content/works/%E6%88%91%E7%9A%84%E4%BD%9C%E5%93%81.mdx",
    );
  });

  it("投稿链接带上模板内容", () => {
    const url = new URL(buildWorkSubmitUrl());
    expect(url.pathname).toBe(
      "/InvolutionHell/involutionhell/new/main/content/works",
    );
    expect(url.searchParams.get("value")).toBe(WORK_TEMPLATE);
  });
});

describe("works content contract", () => {
  it("TEMPLATE.md 与投稿按钮用的模板一致", () => {
    const file = readFileSync(
      path.resolve(__dirname, "../content/works/TEMPLATE.md"),
      "utf8",
    );
    expect(file).toBe(WORK_TEMPLATE);
  });

  it("每个话题在中英文文案里都有翻译", () => {
    for (const tp of WORK_TOPICS) {
      expect(zh.works.topics[tp]).toBeTruthy();
      expect(en.works.topics[tp]).toBeTruthy();
    }
  });
});
