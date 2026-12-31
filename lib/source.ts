import { docs } from "@/.source";
import { loader, getSlugs } from "fumadocs-core/source";
import { defineI18n } from "fumadocs-core/i18n";
import { routing, type Locale } from "@/i18n/routing";
import { isDraftOrHidden } from "./doc-entry";
import { convertSlugToPinyin } from "./leetcode-slug";

/**
 * fumadocs i18n 配置。
 *
 * languages: zh / en；defaultLanguage = zh（社区主体语言，不带后缀的 .mdx
 * 文件视为 zh）。parser='dot' 让 fumadocs 按文件后缀识别语言：
 *
 *   foo.mdx     → zh（默认）
 *   foo.en.mdx  → en
 *   foo.zh.mdx  → 与 foo.mdx 冲突，仓库里不应该出现这种命名（已批量
 *                normalize 过：把英文原文重命名为 .en.mdx，把 .zh.mdx
 *                改为不带后缀）
 *
 * fallbackLanguage = "zh"：访问 /en/docs/<slug> 时如果对应 .en.mdx 不
 * 存在，回退渲染原文（zh）避免 404。这是文档站的合理用户体验：未翻译
 * 的文章显示中文版好过空白页。
 *
 * hideLocale 在我们的架构里没有作用 —— URL locale 段由 next-intl 中间
 * 件自动加（fumadocs baseUrl 仍为 /docs，next-intl 把整个路径前缀成
 * /<locale>/docs）。fumadocs 自身不再做 URL 重写。
 */
// Both legacy space/case filenames are the same document ID as the newer
// kebab-case zh/en copies. Retain the old Markdown in Git, but do not publish
// duplicate routes. Fumadocs' dot parser strips the locale suffix from this
// virtual storage key before transformers run.
const RETIRED_COUNTING_STARS_PATH =
  "career/interview-prep/leetcode/Counting Stars-Inter-Uni Programming Contest.md";

const i18n = defineI18n({
  languages: ["zh", "en"],
  defaultLanguage: "zh",
  parser: "dot",
  fallbackLanguage: "zh",
});

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
  i18n,
  transformers: [
    ({ storage }) => {
      storage.delete(RETIRED_COUNTING_STARS_PATH);
      for (const path of storage.getFiles()) {
        const file = storage.read(path);
        if (
          file &&
          file.format === "page" &&
          path.startsWith("career/interview-prep/leetcode/")
        ) {
          const defaultSlugs = getSlugs(path);
          const newSlugs = defaultSlugs.map(convertSlugToPinyin);

          // 强制覆盖 Fumadocs-MDX 预生成的 slugs
          file.slugs = newSlugs;
        }
      }
    },
  ],
});

// 回退时 page.locale 仍是请求语言，只有 path 保留了 dot parser 的原文件名。
export function getDocLocale(path: string): Locale {
  return /\.en\.mdx?$/.test(path) ? "en" : "zh";
}

export function getPublishedDocLocales(slugs: string[]) {
  return routing.locales.filter((locale) => {
    const page = source.getPage(slugs, locale);
    return page && getDocLocale(page.path) === locale && !isDraftOrHidden(page);
  });
}
