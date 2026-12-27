import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FeedLoading from "@/app/[locale]/feed/loading";
import RankLoading from "@/app/[locale]/rank/loading";
import ProfileLoading from "@/app/[locale]/u/[username]/loading";

describe("动态页面加载骨架", () => {
  it.each([FeedLoading, RankLoading, ProfileLoading])(
    "%s 在服务端直接输出加载提示，装饰内容不参与读屏和键盘导航",
    (Loading) => {
      const html = renderToStaticMarkup(<Loading />);
      expect(html.match(/role="status"/g)).toHaveLength(1);
      expect(html).toContain("正在加载");
      expect(html).toContain("Loading");
      expect(html).toContain('aria-hidden="true"');
      expect(html).not.toMatch(/<(a|button|input|main)\b|tabindex=/i);
      expect(html).toContain("motion-safe:animate-pulse");
      expect(html).toContain("bg-muted");
    },
  );

  it("分享墙按 PostCard 的响应式网格显示六张卡片", () => {
    const html = renderToStaticMarkup(<FeedLoading />);
    expect(html.match(/<li\b/g)).toHaveLength(6);
    expect(html).toContain("md:grid-cols-2");
    expect(html).toContain("lg:grid-cols-3");
  });

  it("排行榜逐行预留头像与积分条的位置", () => {
    const html = renderToStaticMarkup(<RankLoading />);
    const rows = html.match(/<li\b.*?<\/li>/g) ?? [];
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row).toContain("size-12");
      expect(row).toContain("md:w-64");
    }
  });

  it("个人页在窄屏使用单列，避免十二列的间距撑宽页面", () => {
    const html = renderToStaticMarkup(<ProfileLoading />);
    expect(html).toContain("grid-cols-1 lg:grid-cols-12");
    expect(html).not.toContain("col-span-12");
  });

  it("个人页预留方形头像和三项贡献统计", () => {
    const html = renderToStaticMarkup(<ProfileLoading />);
    expect(html).toContain("size-24");
    expect(html).toContain("grid-cols-3");
    expect(html.match(/<li\b/g)).toHaveLength(3);
  });
});
