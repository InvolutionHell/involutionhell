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
    tools: d.tools,
    demo: d.demo,
    repo: d.repo,
    cover: d.cover,
    sample: d.sample,
  };
}

export function getWorkSummaries(locale: string): WorkSummary[] {
  return worksSource.getPages(locale).map(toWorkSummary);
}
