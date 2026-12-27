import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Locale } from "@/i18n/routing";
import { docPathname, isDraftOrHidden } from "@/lib/doc-entry";
import { SITE_URL } from "@/lib/site-url";
import { source } from "@/lib/source";

const ITEM_LIMIT = 20;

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
      // 英文页面可能回退到中文原文，实际文件路径保留语言后缀。
      if (isDraftOrHidden(page) || /\.en\.mdx?$/.test(page.path) !== en) {
        return [];
      }
      const { updatedAt, updated, lastUpdated, date } = page.data;
      const timestamp = updates
        ? updates[page.path]
        : (updatedAt ?? updated ?? lastUpdated ?? date);
      if (timestamp == null) return [];
      const time = new Date(timestamp).getTime();
      return Number.isFinite(time) ? [{ page, time }] : [];
    })
    .sort((a, b) => b.time - a.time || a.page.path.localeCompare(b.page.path))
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
