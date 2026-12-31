import Giscus from "@giscus/react";
import { DocsPage, type DocsPageProps } from "fumadocs-ui/page";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DocPage, {
  generateMetadata,
  generateStaticParams,
} from "@/app/[locale]/docs/[...slug]/page";
import sitemap from "@/app/sitemap";
import { SITE_URL } from "@/lib/site-url";
import { source } from "@/lib/source";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";

// 只替换 MDX 编译产物，保留 lib/source 的真实 loader、语言回退和 slug 转换。
vi.mock("@/.source", () => {
  function doc(path: string, title: string, data = {}) {
    return {
      type: "page",
      path,
      data: { title, body: () => title, toc: [], ...data },
    };
  }
  const files = [
    doc("guide/intro.mdx", "中文原文", {
      docId: " intro-id ",
      readingMinutes: 3,
    }),
    doc("guide/both/index.mdx", "双语"),
    doc("guide/both/index.en.mdx", "Translated"),
    doc("guide/only.en.md", "English only"),
    doc("guide/Counting Stars.en.md", "Counting Stars"),
    doc(
      "career/interview-prep/leetcode/Counting Stars-Inter-Uni Programming Contest.md",
      "Retired Chinese alias",
    ),
    doc(
      "career/interview-prep/leetcode/Counting Stars-Inter-Uni Programming Contest.en.md",
      "Retired English alias",
    ),
    doc(
      "career/interview-prep/leetcode/counting-stars-inter-uni-programming-contest.zh.md",
      "Current Chinese edition",
    ),
    doc(
      "career/interview-prep/leetcode/counting-stars-inter-uni-programming-contest.en.md",
      "Current English edition",
    ),
    doc("guide/draft.md", "已发布"),
    doc("guide/draft.en.md", "Draft", { draft: true }),
  ];
  return {
    docs: { toFumadocsSource: () => ({ files }) },
    works: { toFumadocsSource: () => ({ files: [] }) },
  };
});

vi.mock("@/generated/doc-updates.json", () => ({
  default: {
    "guide/intro.mdx": "2025-11-20T23:59:00-08:00",
    "guide/both/index.mdx": "2025-10-30T01:00:00+08:00",
    "guide/both/index.en.mdx": "2025-12-10T01:00:00+08:00",
  },
}));
vi.mock("next-intl/server", () => {
  let locale = "zh";
  return {
    setRequestLocale: (value: string) => {
      locale = value;
    },
    getTranslations: async (namespace: "docs" | "docReading") =>
      createTranslator({
        locale,
        messages: locale === "zh" ? zh : en,
        namespace,
      }),
  };
});
vi.mock("fumadocs-ui/page", () => ({
  DocsPage: vi.fn(({ children }: DocsPageProps) => <main>{children}</main>),
  DocsBody: "article",
}));
vi.mock("@/mdx-components", () => ({ getMDXComponents: () => ({}) }));
vi.mock("@/app/components/EditOnGithub", () => ({ EditOnGithub: () => null }));
vi.mock("@/app/components/Contributors", () => ({ Contributors: () => null }));
vi.mock("@/app/components/DocsAssistant", () => ({
  DocsAssistant: () => null,
}));
vi.mock("@/app/components/LicenseNotice", () => ({
  LicenseNotice: () => null,
}));
vi.mock("@/app/components/PageFeedback", () => ({ PageFeedback: () => null }));
vi.mock("@/app/components/DocHistoryPanel", () => ({
  DocHistoryPanel: () => null,
}));
vi.mock("@/app/components/DocShareButton", () => ({
  DocShareButton: () => null,
}));

// 取挂载后的快照，验证实际传给 Giscus 的语言和讨论映射，不加载 iframe。
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => boolean) =>
    snapshot(),
}));
vi.mock("@/app/components/ThemeProvider", () => ({
  useTheme: () => ({ theme: "dark" }),
}));
vi.mock("@giscus/react", () => ({ default: vi.fn(() => null) }));

function props(locale: string, name: string) {
  return { params: Promise.resolve({ locale, slug: ["guide", name] }) };
}

async function renderDoc(locale: string, name: string) {
  const page = await DocPage(props(locale, name));
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={{}}>
      {page}
    </NextIntlClientProvider>,
  );
}

describe("文档语言回退", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["zh", "预计阅读 3 分钟", "上一篇", "下一篇", "both"],
    ["en", "3 min read", "Previous", "Next", "only"],
  ])(
    "原文和回退页使用 %s 的阅读文案和目录，日期取实际正文",
    async (locale, minutes, prev, next, slug) => {
      const html = await renderDoc(locale, "intro");
      expect(html).toContain(minutes);
      expect(html).toContain(
        '<time dateTime="2025-11-20T23:59:00-08:00">2025-11-20</time>',
      );
      expect(html).toContain('"dateModified":"2025-11-20T23:59:00-08:00"');
      const items = vi.mocked(DocsPage).mock.lastCall?.[0].footer?.items;
      expect(items?.previous).toMatchObject({ description: prev });
      expect(items?.next).toMatchObject({
        description: next,
        url: `/${locale}/docs/guide/${slug}`,
      });
    },
  );

  it("译文只展示本语言的人工修改时间，未知时不生成日期", async () => {
    expect(await renderDoc("en", "both")).toContain("2025-12-10");
    expect(await renderDoc("zh", "both")).toContain("2025-10-30");
    const html = await renderDoc("en", "only");
    expect(html).toContain(en.docReading.unknown);
    expect(html).not.toContain("dateModified");
  });

  it("英文路由继续预渲染中文原文，顶部提示，评论仍用英文和原 docId", async () => {
    const slug = ["guide", "intro"];
    expect(source.getPage(slug, "en")).toMatchObject({
      locale: "en",
      path: "guide/intro.mdx",
    });
    expect(await generateStaticParams()).toContainEqual({ locale: "en", slug });
    const html = await renderDoc("en", "intro");
    expect(html).toContain("中文原文");
    expect(html).toMatch(/role="note"[^>]*>[^<]*Chinese original.*<h1/);
    expect(html).toContain('"inLanguage":"zh-CN"');
    expect(vi.mocked(Giscus).mock.lastCall?.[0]).toMatchObject({
      lang: "en",
      mapping: "specific",
      term: "intro-id",
    });
  });

  it.each([
    ["zh", "intro", "zh-CN", "specific", "intro-id"],
    ["en", "both", "en", "pathname", undefined],
  ] as const)(
    "%s/%s 无回退提示且保留评论映射",
    async (locale, name, lang, mapping, term) => {
      const html = await renderDoc(locale, name);
      expect(html).not.toContain('role="note"');
      expect(vi.mocked(Giscus).mock.lastCall?.[0]).toMatchObject({
        lang,
        mapping,
        term,
      });
    },
  );

  it.each(["zh", "en"])(
    "原文和回退页都只声明中文版本（%s）",
    async (locale) => {
      const metadata = await generateMetadata(props(locale, "intro"));
      expect(metadata.alternates).toEqual({
        canonical: "/zh/docs/guide/intro",
        languages: {
          "zh-CN": "/zh/docs/guide/intro",
          "x-default": "/zh/docs/guide/intro",
        },
      });
      expect(metadata.openGraph?.locale).toBe("zh_CN");
    },
  );

  it("回退页的 Open Graph、Twitter 和结构化数据复用中文原图，译文单独出图", async () => {
    const original = await generateMetadata(props("zh", "intro"));
    const fallback = await generateMetadata(props("en", "intro"));
    const images = original.openGraph?.images;
    expect(images).toEqual([
      {
        url: expect.stringMatching(/\/og\/docs\/[a-f0-9]{64}\.png$/),
        alt: "中文原文",
        width: 1200,
        height: 630,
        type: "image/png",
      },
    ]);
    expect(fallback.openGraph?.images).toEqual(images);
    expect(fallback.twitter?.images).toEqual(images);
    const html = await renderDoc("en", "intro");
    const [card] = Array.isArray(images) ? images : [];
    if (!card || typeof card !== "object" || !("url" in card))
      throw new Error("文档页缺少分享图地址");
    expect(html).toContain(`"image":${JSON.stringify(card.url)}`);
    const zh = await generateMetadata(props("zh", "both"));
    const en = await generateMetadata(props("en", "both"));
    expect(en.openGraph?.images).not.toEqual(zh.openGraph?.images);
    expect(en.twitter?.images).toEqual(en.openGraph?.images);
    const draft = await generateMetadata(props("en", "draft"));
    expect(draft.openGraph?.images).toEqual([]);
    expect(draft.twitter?.images).toEqual([]);
  });

  it("双语文档保留互链，只有英文的文档不会链接到不存在的中文页", async () => {
    for (const locale of ["zh", "en"]) {
      const metadata = await generateMetadata(props(locale, "both"));
      expect(metadata.alternates).toEqual({
        canonical: `/${locale}/docs/guide/both`,
        languages: {
          "zh-CN": "/zh/docs/guide/both",
          "en-US": "/en/docs/guide/both",
          "x-default": "/zh/docs/guide/both",
        },
      });
    }
    const only = await generateMetadata(props("en", "only"));
    expect(only.alternates).toEqual({
      canonical: "/en/docs/guide/only",
      languages: {
        "en-US": "/en/docs/guide/only",
        "x-default": "/en/docs/guide/only",
      },
    });
  });

  it("英文文件名中的空格在 metadata 和 sitemap 中只编码一次", async () => {
    const path = "/en/docs/guide/Counting%20Stars";
    const metadata = await generateMetadata(props("en", "Counting%20Stars"));
    expect(metadata.alternates?.canonical).toBe(path);
    expect(metadata.alternates?.languages?.["en-US"]).toBe(path);
    expect(sitemap()).toContainEqual(
      expect.objectContaining({ url: SITE_URL + path }),
    );
  });

  it("only publishes the current Counting Stars document in both languages", async () => {
    const prefix = ["career", "interview-prep", "leetcode"];
    const legacy = [
      ...prefix,
      "Counting%20Stars-Inter-Uni%20Programming%20Contest",
    ];
    const current = [...prefix, "counting-stars-inter-uni-programming-contest"];
    const oldPath = "/docs/" + legacy.join("/");
    const newPath = "/docs/" + current.join("/");
    const entries = sitemap();
    const params = await generateStaticParams();

    for (const locale of ["zh", "en"] as const) {
      expect(source.getPage(legacy, locale)).toBeUndefined();
      expect(source.getPage(current, locale)?.data.title).toBe(
        locale === "zh" ? "Current Chinese edition" : "Current English edition",
      );
      expect(
        source.getPages(locale).map((page) => page.slugs),
      ).not.toContainEqual(legacy);
      expect(JSON.stringify(source.getPageTree(locale))).not.toContain(
        "Retired",
      );
      expect(params).not.toContainEqual({ locale, slug: legacy });
      expect(params).toContainEqual({ locale, slug: current });
      expect(
        entries.some(
          (entry) => entry.url === `${SITE_URL}/${locale}${oldPath}`,
        ),
      ).toBe(false);
      const entry = entries.find(
        (entry) => entry.url === `${SITE_URL}/${locale}${newPath}`,
      );
      expect(entry?.alternates?.languages).toEqual({
        "zh-CN": `${SITE_URL}/zh${newPath}`,
        "en-US": `${SITE_URL}/en${newPath}`,
      });
      const metadata = await generateMetadata({
        params: Promise.resolve({ locale, slug: current }),
      });
      expect(metadata.alternates?.canonical).toBe(`/${locale}${newPath}`);
    }
  });

  it("sitemap 的条目和语言链接都只列真实发布的版本", () => {
    const entries = sitemap();
    const languages = (path: string) =>
      entries.find((entry) => entry.url === SITE_URL + path)?.alternates
        ?.languages;
    for (const name of ["intro", "draft"]) {
      expect(
        entries.some(
          (entry) => entry.url === `${SITE_URL}/en/docs/guide/${name}`,
        ),
      ).toBe(false);
      expect(languages(`/zh/docs/guide/${name}`)).toEqual({
        "zh-CN": `${SITE_URL}/zh/docs/guide/${name}`,
      });
    }
    for (const locale of ["zh", "en"]) {
      expect(languages(`/${locale}/docs/guide/both`)).toEqual({
        "zh-CN": `${SITE_URL}/zh/docs/guide/both`,
        "en-US": `${SITE_URL}/en/docs/guide/both`,
      });
    }
    expect(languages("/en/docs/guide/only")).toEqual({
      "en-US": `${SITE_URL}/en/docs/guide/only`,
    });
    expect(languages("/zh/rank")?.["en-US"]).toBe(`${SITE_URL}/en/rank`);
  });
});
