import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";

const boot = readFileSync("public/site-analytics.js", "utf8");

// 用模拟文档记录脚本的插入顺序，绝不下载第三方统计脚本。
function simulate(path: string) {
  type Script = {
    id: string;
    src: string;
    referrerPolicy: string;
    dataset: Record<string, string>;
  };
  const scripts: Script[] = [];
  const window = {
    location: new URL(path, "https://site.invalid"),
    dataLayer: [] as ArrayLike<unknown>[],
  };
  const queuedAtInsert: number[] = [];
  const document = {
    createElement: (tag: string) => {
      expect(tag).toBe("script");
      return { dataset: {} };
    },
    head: {
      appendChild: (el: Script) => {
        queuedAtInsert.push(window.dataLayer.length);
        scripts.push(el);
      },
    },
    getElementById: (id: string) => scripts.find((s) => s.id === id),
  };
  // 模拟重复加载，确保不会重复计量。
  for (let i = 0; i < 2; i++)
    runInNewContext(
      boot,
      { window, document, URLSearchParams },
      { timeout: 1000 },
    );
  return {
    scripts,
    queuedAtInsert,
    events: window.dataLayer.map((item) => Array.from(item)),
  };
}

describe("统计初始化与会话隐私", () => {
  test.each([
    "/zh/login",
    "/en/login/verify",
    "/login/",
    "/en/sso/authorize",
    "/zh/sso/authorize?client_id=site",
    "/zh/settings",
    "/zh/charity",
    "/en/charity/",
    "/charity",
    "/en/admin/events",
    "/zh/docs?code=example",
    "/en?state=example",
    "/en/docs#token=test",
    "/zh?access_token=test",
    "/en/docs?%74oken=value",
  ])("敏感入口 %s 不加载统计", (path) => {
    const { scripts, events } = simulate(path);
    expect(scripts).toEqual([]);
    expect(events).toEqual([]);
  });

  test.each(["/zh", "/en/docs#example", "/zh/feed?tab=links"])(
    "公开入口 %s 在插入脚本前配置广告限制",
    (path) => {
      const { scripts, events, queuedAtInsert } = simulate(path);
      expect(scripts.map((s) => new URL(s.src).hostname)).toEqual([
        "www.googletagmanager.com",
        "umami.involutionhell.com",
      ]);
      expect(scripts.every((s) => s.referrerPolicy === "no-referrer")).toBe(
        true,
      );
      expect(scripts[1].dataset).toMatchObject({
        excludeSearch: "true",
        excludeHash: "true",
      });
      expect(queuedAtInsert).toEqual([5, 5]);
      expect(events.slice(0, 3)).toEqual([
        [
          "consent",
          "default",
          {
            ad_storage: "denied",
            ad_user_data: "denied",
            ad_personalization: "denied",
          },
        ],
        ["set", "allow_google_signals", false],
        ["set", "allow_ad_personalization_signals", false],
      ]);
      expect(events[3][0]).toBe("js");
      expect(events[4]).toEqual([
        "config",
        new URL(scripts[0].src).searchParams.get("id"),
      ]);
      expect(events).toHaveLength(5);
    },
  );
});
