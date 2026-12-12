import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  WORK_STAGES,
  WORK_TEMPLATE,
  WORK_TOPICS,
  buildWorkEditUrl,
  buildWorkSubmitUrl,
  countWorksByStage,
  countWorksByTopic,
  filterWorks,
  isWorkStage,
  isWorkTopic,
  moreByAuthor,
  sortWorks,
  toIsoDay,
  type WorkSummary,
} from "@/lib/works";
import { workFrontmatterSchema } from "@/lib/works-schema";
import matter from "gray-matter";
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
    stage: "usable",
    tools: ["Claude Code"],
    stack: [],
    featured: false,
    sample: false,
    ...overrides,
  };
}

describe("works helpers", () => {
  it("精选在前、示例在最后，同类按日期倒序", () => {
    const sorted = sortWorks([
      work({ slug: "sample-new", sample: true, date: "2026-12-30" }),
      work({ slug: "old", date: "2026-01-01" }),
      work({ slug: "new", date: "2026-12-01" }),
      work({ slug: "picked", featured: true, date: "2025-01-01" }),
    ]);
    expect(sorted.map((w) => w.slug)).toEqual([
      "picked",
      "new",
      "old",
      "sample-new",
    ]);
  });

  it("按话题和阶段组合筛选，null 表示不限", () => {
    const list = [
      work({ slug: "a", topics: ["agent", "testing"], stage: "first-try" }),
      work({ slug: "b", topics: ["testing"], stage: "has-users" }),
      work({ slug: "c", topics: ["deploy"], stage: "has-users" }),
    ];
    const slugs = (
      topic: WorkSummary["topics"][number] | null,
      stage: WorkSummary["stage"] | null,
    ) => filterWorks(list, { topic, stage }).map((w) => w.slug);
    expect(slugs("testing", null)).toEqual(["a", "b"]);
    expect(slugs(null, "has-users")).toEqual(["b", "c"]);
    expect(slugs("testing", "has-users")).toEqual(["b"]);
    expect(slugs(null, null)).toHaveLength(3);
  });

  it("阶段计数", () => {
    const counts = countWorksByStage([
      work({ stage: "usable" }),
      work({ stage: "usable" }),
      work({ stage: "has-users" }),
    ]);
    expect(counts).toEqual({ "first-try": 0, usable: 2, "has-users": 1 });
  });

  it("作者的其他作品：按 GitHub 账号匹配，排除自己和示例", () => {
    const current = work({ slug: "me", authorGithub: "Mira" });
    const list = [
      current,
      work({ slug: "two", authorGithub: "mira", date: "2026-12-05" }),
      work({ slug: "sample", authorGithub: "mira", sample: true }),
      work({ slug: "other", authorGithub: "someone" }),
      work({ slug: "same-name-no-gh", author: "someone" }),
    ];
    expect(moreByAuthor(list, current).map((w) => w.slug)).toEqual(["two"]);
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

  it("isWorkTopic / isWorkStage 只认白名单", () => {
    expect(isWorkStage("usable")).toBe(true);
    expect(isWorkStage("done")).toBe(false);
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

  it("每个话题和阶段在中英文文案里都有翻译", () => {
    for (const tp of WORK_TOPICS) {
      expect(zh.works.topics[tp]).toBeTruthy();
      expect(en.works.topics[tp]).toBeTruthy();
    }
    for (const st of WORK_STAGES) {
      expect(zh.works.stages[st]).toBeTruthy();
      expect(en.works.stages[st]).toBeTruthy();
    }
  });

  const worksDir = path.resolve(__dirname, "../content/works");
  const workFiles = readdirSync(worksDir).filter((f) => f.endsWith(".mdx"));

  it.each(workFiles)("%s 的 frontmatter 合规", (file) => {
    const { data } = matter(readFileSync(path.join(worksDir, file), "utf8"));
    const result = workFrontmatterSchema.safeParse(data);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it("模板本身的 frontmatter 合规", () => {
    const { data } = matter(WORK_TEMPLATE);
    expect(workFrontmatterSchema.safeParse(data).success).toBe(true);
  });

  it("没有 demo 也没有 repo 的作品不合规", () => {
    const { data } = matter(WORK_TEMPLATE);
    delete data.demo;
    delete data.repo;
    expect(workFrontmatterSchema.safeParse(data).success).toBe(false);
  });
});
