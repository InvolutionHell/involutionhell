import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Locale } from "@/i18n/routing";
import { docPathname, isDraftOrHidden } from "@/lib/doc-entry";
import { SITE_URL } from "@/lib/site-url";
import { getDocLocale, source } from "@/lib/source";
import type { DateLike } from "@/app/types/doc";

const ITEM_LIMIT = 20;

// 旧题解同时有日/月/年和年.月.日-时:分，不能让构建机的地区或时区决定顺序。
function timestamp(value: DateLike) {
  if (value == null) return NaN;
  if (typeof value === "string") {
    const dayFirst = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
    if (dayFirst) return Date.UTC(+dayFirst[3], +dayFirst[2] - 1, +dayFirst[1]);
    const legacy =
      /^(\d{4})[./](\d{1,2})[./](\d{1,2})(?:[ -](\d{1,2}):(\d{2}))?$/.exec(
        value,
      );
    if (legacy)
      return Date.UTC(
        +legacy[1],
        +legacy[2] - 1,
        +legacy[3],
        Number(legacy[4] ?? 0),
        Number(legacy[5] ?? 0),
      );
  }
  return new Date(value).getTime();
}

function escapeXml(text: string) {
  return text
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function docRss(locale: Locale) {
  const en = locale === "en";
  const self = `${SITE_URL}/${en ? "rss.en.xml" : "rss.xml"}`;
  // 只有缺少整份更新时间表时才使用 frontmatter，避免补回被生成器排除的记录。
  const file = join(process.cwd(), "generated/doc-updates.json");
  const updates: Record<string, string> | undefined = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : undefined;
  const entries = source
    .getPages(locale)
    .flatMap((page) => {
      if (
        !page.slugs.length ||
        !page.data.title.trim() ||
        isDraftOrHidden(page) ||
        getDocLocale(page.path) !== locale
      ) {
        return [];
      }
      const { updatedAt, updated, lastUpdated, date } = page.data;
      const candidates = updates
        ? [updates[page.path]]
        : [updatedAt, updated, lastUpdated, date];
      const time = candidates.map(timestamp).find(Number.isFinite);
      return time === undefined ? [] : [{ page, time }];
    })
    .sort(
      (a, b) => b.time - a.time || a.page.path.localeCompare(b.page.path, "en"),
    )
    .slice(0, ITEM_LIMIT);

  const items = entries.map(({ page, time }) => {
    const link = escapeXml(`${SITE_URL}/${locale}${docPathname(page.slugs)}`);
    const { title, description } = page.data;
    return `    <item>
      <title>${escapeXml(title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${new Date(time).toUTCString()}</pubDate>
      <description>${escapeXml(description?.trim() || title)}</description>
    </item>`;
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Involution Hell · ${en ? "Documentation updates" : "文档更新"}</title>
    <link>${escapeXml(SITE_URL)}/${locale}</link>
    <atom:link href="${escapeXml(self)}" rel="self" type="application/rss+xml" />
    <description>${en ? "New and updated Involution Hell documentation." : "内卷地狱最近新增和更新的文档。"}</description>
    <language>${en ? "en" : "zh-CN"}</language>
${items.join("\n")}
  </channel>
</rss>
`;
  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
}
