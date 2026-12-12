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

export function isWorkTopic(value: unknown): value is WorkTopic {
  return (
    typeof value === "string" &&
    (WORK_TOPICS as readonly string[]).includes(value)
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
  tools: string[];
  demo?: string;
  repo?: string;
  cover?: string;
  sample: boolean;
}

export function sortWorks(list: WorkSummary[]): WorkSummary[] {
  return [...list].sort((a, b) => {
    if (a.sample !== b.sample) return a.sample ? 1 : -1;
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.slug.localeCompare(b.slug);
  });
}

export function filterWorksByTopic(
  list: WorkSummary[],
  topic: WorkTopic | null,
): WorkSummary[] {
  if (!topic) return list;
  return list.filter((w) => w.topics.includes(topic));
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

export function toIsoDay(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toISOString().slice(0, 10);
}

const REPO = "https://github.com/InvolutionHell/involutionhell";
export const WORKS_CONTENT_DIR = "content/works";

export function buildWorkEditUrl(filePath: string): string {
  const encoded = [WORKS_CONTENT_DIR, ...filePath.split("/")]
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
description: 一句话说清楚它是什么、解决什么问题
author: 你的昵称
authorGithub: your-github-id
date: 2026-01-01
topics:
  - agent
tools:
  - Claude Code
demo: https://example.com
repo: https://github.com/you/your-repo
---

## 它是什么

一两段话：做了什么、给谁用、现在能用到什么程度。可以放截图或 GIF。

## 用了什么工具和模型

- 编码：例如 Claude Code / Cursor / Codex
- 模型：例如 Claude、GPT、本地模型
- 部署和其他服务：例如 Vercel、Supabase

## 关键提示词

贴 1 到 3 段真正起作用的提示词，说明在什么阶段用的。

\`\`\`text
在这里贴提示词
\`\`\`

## 卡在哪里

AI 写不出来、写错了、或者你自己没想清楚的地方。

## 怎么解决的

换了什么说法、补了什么上下文、哪部分最后是自己手写的。

## 如果重来一次

会换什么工具、提示词怎么写、哪一步应该更早做。
`;
