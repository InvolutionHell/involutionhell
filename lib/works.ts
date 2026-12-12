export const WORK_TOPICS = [
  "agent",
  "fullstack",
  "deploy",
  "testing",
  "ai-app",
  "tooling",
  "game",
  "data",
] as const;

export type WorkTopic = (typeof WORK_TOPICS)[number];

export const WORK_STAGES = ["first-try", "usable", "has-users"] as const;

export type WorkStage = (typeof WORK_STAGES)[number];

export function isWorkTopic(value: unknown): value is WorkTopic {
  return (
    typeof value === "string" &&
    (WORK_TOPICS as readonly string[]).includes(value)
  );
}

export function isWorkStage(value: unknown): value is WorkStage {
  return (
    typeof value === "string" &&
    (WORK_STAGES as readonly string[]).includes(value)
  );
}

export interface WorkSummary {
  slug: string;
  title: string;
  description: string;
  author: string;
  authorGithub?: string;
  date: string;
  topics: WorkTopic[];
  stage: WorkStage;
  tools: string[];
  stack: string[];
  demo?: string;
  repo?: string;
  cover?: string;
  featured: boolean;
  sample: boolean;
}

export function sortWorks(list: WorkSummary[]): WorkSummary[] {
  return [...list].sort((a, b) => {
    if (a.sample !== b.sample) return a.sample ? 1 : -1;
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.slug.localeCompare(b.slug);
  });
}

export interface WorkFilter {
  topic: WorkTopic | null;
  stage: WorkStage | null;
}

export function filterWorks(
  list: WorkSummary[],
  { topic, stage }: WorkFilter,
): WorkSummary[] {
  return list.filter(
    (w) =>
      (!topic || w.topics.includes(topic)) && (!stage || w.stage === stage),
  );
}

export function countWorksByTopic(
  list: WorkSummary[],
): Record<WorkTopic, number> {
  const counts = Object.fromEntries(WORK_TOPICS.map((t) => [t, 0])) as Record<
    WorkTopic,
    number
  >;
  for (const w of list) {
    for (const t of new Set(w.topics)) counts[t] += 1;
  }
  return counts;
}

export function countWorksByStage(
  list: WorkSummary[],
): Record<WorkStage, number> {
  const counts = Object.fromEntries(WORK_STAGES.map((t) => [t, 0])) as Record<
    WorkStage,
    number
  >;
  for (const w of list) counts[w.stage] += 1;
  return counts;
}

export function moreByAuthor(
  list: WorkSummary[],
  current: WorkSummary,
  limit = 3,
): WorkSummary[] {
  const key = (w: WorkSummary) =>
    w.authorGithub ? `gh:${w.authorGithub.toLowerCase()}` : `name:${w.author}`;
  const target = key(current);
  return sortWorks(
    list.filter(
      (w) => w.slug !== current.slug && !w.sample && key(w) === target,
    ),
  ).slice(0, limit);
}

export function toIsoDay(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toISOString().slice(0, 10);
}

const REPO = "https://github.com/InvolutionHell/involutionhell";
export const WORKS_CONTENT_DIR = "content/works";

export function buildWorkEditUrl(filePath: string): string {
  const encoded = [...WORKS_CONTENT_DIR.split("/"), ...filePath.split("/")]
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return `${REPO}/edit/main/${encoded}`;
}

export const WORKS_GUIDE_URL = `${REPO}/blob/main/${WORKS_CONTENT_DIR}/README.md`;

export function buildWorkSubmitUrl(): string {
  const params = new URLSearchParams({
    filename: "your-work-slug.mdx",
    value: WORK_TEMPLATE,
  });
  return `${REPO}/new/main/${WORKS_CONTENT_DIR}?${params.toString()}`;
}

// 和 content/works/TEMPLATE.md 保持一致（tests/works.test.ts 会校验）。
export const WORK_TEMPLATE = `---
title: 作品名
description: 一句话：它帮谁解决什么问题
author: 你的昵称
authorGithub: your-github-id
date: 2026-01-01
topics:
  - ai-app
stage: usable
tools:
  - Claude Code
stack:
  - Next.js
demo: https://example.com
repo: https://github.com/you/your-repo
---

> demo 和 repo 至少填一个，别人要能直接试用。把截图或 30 秒录屏放在这一段，然后删掉这句提示。

## 怎么做的

- 技术栈和部署：
- 花了多长时间、大概多少钱（API 和部署费用）：
- 人和 AI 怎么分工：哪些是你想的、你改的、你验证的

## 关键提示词

贴 1 到 3 条原文，并说一句为什么这样写有效。

\`\`\`text
在这里贴提示词
\`\`\`

## 卡点和解法

至少写一个。

- 卡在哪：
- 试过什么：
- 最后怎么解决的、背后的原理：（能链到知识库文章更好）

## 安全和成本自检

- [ ] 仓库和前端代码里没有 API Key 或密码
- [ ] 有登录或数据库的话，别人看不到别人的数据
- [ ] 用量暴涨时不会产生意外账单

## 下一步和想要的反馈

接下来打算做什么，希望大家帮你看哪里。
`;
