// 必须先于 @/.source 求值：.source 引入的部分文档 mdx 会 import 依赖 lib/source
// 的组件（如 SectionIndex），而 lib/source 顶层就读 .source 的 docs。若入口先进
// .source，会在 docs 初始化前触发 lib/source，构建时报 "Cannot access before
// initialization"。
import "./source";
import { works } from "@/.source";
import { loader } from "fumadocs-core/source";
import { defineI18n } from "fumadocs-core/i18n";
import { isWorkTopic, toIsoDay, type WorkSummary } from "./works";

// 与 lib/source.ts 同一套约定：foo.mdx 是中文原文，foo.en.mdx 是英文翻译，
// 缺翻译时 /en/works/foo 回退渲染中文。
const i18n = defineI18n({
  languages: ["zh", "en"],
  defaultLanguage: "zh",
  parser: "dot",
  fallbackLanguage: "zh",
});

export const worksSource = loader({
  baseUrl: "/works",
  source: works.toFumadocsSource(),
  i18n,
});

export type WorkPage = NonNullable<ReturnType<typeof worksSource.getPage>>;

export function toWorkSummary(page: WorkPage): WorkSummary {
  const d = page.data;
  return {
    slug: page.slugs.join("/"),
    title: d.title,
    description: d.description,
    author: d.author,
    authorGithub: d.authorGithub,
    date: toIsoDay(d.date),
    topics: d.topics.filter(isWorkTopic),
    stage: d.stage,
    tools: d.tools,
    stack: d.stack,
    demo: d.demo,
    repo: d.repo,
    cover: d.cover,
    featured: d.featured,
    sample: d.sample,
  };
}

export function getWorkSummaries(locale: string): WorkSummary[] {
  return worksSource.getPages(locale).map(toWorkSummary);
}
