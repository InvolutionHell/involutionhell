import { describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";
import { generateMetadata as events } from "@/app/[locale]/events/page";
import { generateMetadata as feed } from "@/app/[locale]/feed/page";
import { generateMetadata as privacy } from "@/app/[locale]/privacy/page";
import { generateMetadata as rank } from "@/app/[locale]/rank/page";

vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: vi.fn(
    async ({ locale, namespace }: { locale: string; namespace: string }) => {
      expect(namespace).toBe("feed");
      return (key: "title" | "subtitle") =>
        (locale === "en" ? en : zh).feed[key];
    },
  ),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

// 元数据验证不渲染客户端导航或调用后端。
vi.mock("@/i18n/navigation", () => ({ Link: () => null }));
vi.mock("@/app/components/Header", () => ({ Header: () => null }));
vi.mock("@/app/components/Footer", () => ({ Footer: () => null }));
vi.mock("@/app/components/rank/ContributorRow", () => ({
  ContributorRow: () => null,
}));
vi.mock("@/app/components/rank/RankTabs", () => ({ RankTabs: () => null }));
vi.mock("@/app/[locale]/feed/components/CategoryTabs", () => ({
  CategoryTabs: () => null,
}));
vi.mock("@/app/[locale]/feed/components/FeedAuthWrapper", () => ({
  FeedAuthWrapper: () => null,
}));
vi.mock("@/app/[locale]/feed/components/FeedTabSwitcher", () => ({
  FeedTabSwitcher: () => null,
}));
vi.mock("@/app/[locale]/feed/components/PostCard", () => ({
  PostCard: () => null,
}));

describe("public page metadata", () => {
  const pages = { events, feed, privacy, rank };

  it.each(Object.entries(pages))(
    "%s has locale-specific, query-free canonicals",
    async (slug, metadata) => {
      const canonical = (locale: string) => `/${locale}/${slug}`;
      const results = await Promise.all(
        ["zh", "en"].map(async (locale) => {
          const props = {
            params: Promise.resolve({ locale }),
            searchParams: Promise.resolve({
              tab: "links",
              window: "7d",
              category: "engineering",
            }),
          };
          const result = await metadata(props);
          expect(result.alternates).toEqual({ canonical: canonical(locale) });
          expect(result.title).toBeTruthy();
          expect(result.description).toBeTruthy();
          expect(result.robots).toBeUndefined();
          return result;
        }),
      );
      expect(results[0].title).not.toBe(results[1].title);
      expect(results[0].description).not.toBe(results[1].description);
      if (slug === "rank") {
        expect(results[0].openGraph?.url).toBe("/zh/rank");
        expect(results[1].openGraph?.url).toBe("/en/rank");
      }
    },
  );

  it.each(Object.entries(pages))(
    "%s rejects an invalid locale",
    async (_, metadata) => {
      await expect(
        metadata({ params: Promise.resolve({ locale: "xx" }) }),
      ).rejects.toThrow("NOT_FOUND");
    },
  );

  it("uses the existing localized feed title and privacy content", async () => {
    for (const locale of ["zh", "en"] as const) {
      const props = { params: Promise.resolve({ locale }) };
      const result = await feed(props);
      expect(result.title).toBe((locale === "en" ? en : zh).feed.title);
      expect(result.description).toContain(
        (locale === "en" ? en : zh).feed.subtitle,
      );
    }
    expect(
      (await privacy({ params: Promise.resolve({ locale: "en" }) })).title,
    ).toBe("Privacy Policy");
    expect(
      (await events({ params: Promise.resolve({ locale: "en" }) })).description,
    ).toContain("original language");
  });
});
