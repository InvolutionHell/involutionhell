import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";
import { HotDocsTab } from "@/app/components/rank/HotDocsTab";
import { GithubReposSkeleton } from "@/app/[locale]/u/[username]/GithubRepos";
import { describe, expect, it } from "vitest";
import FeedLoading from "@/app/[locale]/feed/loading";
import RankLoading from "@/app/[locale]/rank/loading";
import ProfileLoading from "@/app/[locale]/u/[username]/loading";

function render(children: ReactNode, locale: "zh" | "en" = "zh") {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "zh" ? zh : en}
    >
      {children}
    </NextIntlClientProvider>,
  );
}

describe("动态页面加载骨架", () => {
  it.each([
    ["feed", FeedLoading],
    ["rank", RankLoading],
    ["profile", ProfileLoading],
    ["repos", GithubReposSkeleton],
  ] as const)(
    "%s 在服务端只输出当前语言的加载提示，装饰内容不参与读屏和键盘导航",
    (target, Loading) => {
      for (const locale of ["zh", "en"] as const) {
        const html = render(<Loading />, locale);
        const [current, other] = locale === "zh" ? [zh, en] : [en, zh];
        expect(html.match(/role="status"/g)).toHaveLength(1);
        expect(html).toContain(current.loading[target]);
        expect(html).not.toContain(other.loading[target]);
        expect(html).toContain('aria-hidden="true"');
        expect(html).not.toMatch(/<(a|button|input|main)\b|tabindex=/i);
        expect(html).toContain("motion-safe:animate-pulse");
        expect(html).not.toMatch(/(?:^|\s|")animate-pulse\b/);
      }
    },
  );

  it.each(["7d", "30d", "all"] as const)(
    "热门文档 %s 显示选中窗口和本地化的加载状态",
    (windowParam) => {
      const html = render(<HotDocsTab windowParam={windowParam} />, "en");
      const label =
        windowParam === "7d"
          ? en.rank.week
          : windowParam === "30d"
            ? en.rank.month
            : en.rank.all;
      expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
      expect(html).toMatch(
        new RegExp(
          '<button[^>]*aria-pressed="true"[^>]*>' + label + "</button>",
        ),
      );
      expect(html).toContain(en.loading.hotDocs);
      expect(html).toContain("motion-safe:animate-pulse");
    },
  );

  it("分享墙按 PostCard 的响应式网格显示六张卡片", () => {
    const html = render(<FeedLoading />);
    expect(html.match(/<li\b/g)).toHaveLength(6);
    expect(html).toContain("md:grid-cols-2");
    expect(html).toContain("lg:grid-cols-3");
  });

  it("排行榜逐行预留头像与积分条的位置", () => {
    const html = render(<RankLoading />);
    const rows = html.match(/<li\b.*?<\/li>/g) ?? [];
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row).toContain("size-12");
      expect(row).toContain("md:w-64");
    }
  });

  it("个人页在窄屏使用单列，避免十二列的间距撑宽页面", () => {
    const html = render(<ProfileLoading />);
    expect(html).toContain("grid-cols-1 lg:grid-cols-12");
    expect(html).not.toContain("col-span-12");
  });

  it("个人页预留方形头像和三项贡献统计", () => {
    const html = render(<ProfileLoading />);
    expect(html).toContain("size-24");
    expect(html).toContain("grid-cols-3");
    expect(html.match(/<li\b/g)).toHaveLength(3);
  });
});
