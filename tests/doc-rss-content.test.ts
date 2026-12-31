import { expect, it, vi } from "vitest";
import { docFiles } from "./fixtures/doc-files";
import { docPathname, isDraftOrHidden } from "@/lib/doc-entry";
import { docRss } from "@/lib/doc-rss";
import { SITE_URL } from "@/lib/site-url";
import { getDocLocale, source } from "@/lib/source";

vi.mock("@/.source", () => ({
  docs: { toFumadocsSource: () => ({ files: docFiles }) },
}));

it.each(["zh", "en"] as const)(
  "%s 订阅仅包含实际发布的 20 条独立文档地址",
  async (locale) => {
    const links = new Set(
      source
        .getPages(locale)
        .filter(
          (page) =>
            getDocLocale(page.path) === locale && !isDraftOrHidden(page),
        )
        .map((page) => `${SITE_URL}/${locale}${docPathname(page.slugs)}`),
    );
    const xml = await docRss(locale).text();
    const entries = [
      ...xml.matchAll(
        /<item>[\s\S]*?<link>([^<]+)<\/link>[\s\S]*?<pubDate>([^<]+)<\/pubDate>/g,
      ),
    ];
    expect(entries).toHaveLength(20);
    let latest = Infinity;
    for (const [, url, date] of entries) {
      expect(links.delete(url), url).toBe(true);
      expect(Date.parse(date)).toBeLessThanOrEqual(latest);
      latest = Date.parse(date);
    }
  },
);
