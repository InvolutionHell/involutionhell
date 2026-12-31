import { once } from "node:events";
import { PassThrough } from "node:stream";
import { Suspense, type ReactNode } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FeedPage from "@/app/[locale]/feed/page";
import FeedLoading from "@/app/[locale]/feed/loading";
import en from "@/messages/en.json";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "feed" | "feed.category") =>
    createTranslator({ locale: "en", messages: en, namespace }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/app/components/Header", () => ({ Header: () => null }));
vi.mock("@/app/components/Footer", () => ({ Footer: () => null }));
vi.mock("@/app/[locale]/feed/components/FeedAuthWrapper", () => ({
  FeedAuthWrapper: () => null,
}));

function feed(tab: "links" | "posts") {
  return FeedPage({
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve({ tab }),
  });
}

function withLocale(children: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={en}>
      {children}
    </NextIntlClientProvider>
  );
}

describe("分享墙状态", () => {
  beforeEach(() => vi.stubEnv("BACKEND_URL", "http://127.0.0.1:8080"));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("等待后端时先输出六张卡片的加载骨架，响应后再输出文章", async () => {
    let resolve!: (response: Response) => void;
    const response = new Promise<Response>((done) => {
      resolve = done;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => response),
    );
    const output = new PassThrough();
    output.setEncoding("utf8");
    let html = "";
    output.on("data", (chunk: string) => {
      html += chunk;
    });
    const first = once(output, "data");
    const end = once(output, "end");
    const stream = renderToPipeableStream(
      withLocale(
        <div>
          <Suspense fallback={<FeedLoading />}>{feed("posts")}</Suspense>
        </div>,
      ),
      {
        onShellReady() {
          stream.pipe(output);
        },
      },
    );
    try {
      await first;
      expect(html).toContain(en.loading.feed);
      expect(html.match(/<li\b/g)).toHaveLength(6);
      expect(html).not.toContain("First post");
      resolve(
        Response.json({
          success: true,
          data: [
            {
              id: 1,
              title: "First post",
              slug: "first",
              authorUsername: "test",
              createdAt: "2026-01-01T00:00:00Z",
              tags: [],
            },
          ],
        }),
      );
      await end;
      expect(html).toContain("First post");
      expect(html.indexOf(en.loading.feed)).toBeLessThan(
        html.indexOf("First post"),
      );
    } finally {
      stream.abort();
      output.destroy();
    }
  });

  it.each(["posts", "links"] as const)(
    "%s 区分空列表和失败响应",
    async (tab) => {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ success: true, data: [] }))
        .mockResolvedValueOnce(Response.json({ success: false }));
      vi.stubGlobal("fetch", request);
      const empty = renderToStaticMarkup(withLocale(await feed(tab)));
      const failed = renderToStaticMarkup(withLocale(await feed(tab)));
      const emptyLabel = tab === "posts" ? en.feed.noPosts : en.feed.empty;
      expect(empty).toContain(emptyLabel);
      expect(empty).not.toContain(en.feed.failed);
      expect(failed).toContain('role="alert"');
      expect(failed).toContain(en.feed.failed);
      expect(failed).not.toContain(emptyLabel);
    },
  );

  it("三次请求都失败时结束等待，显示错误", async () => {
    const request = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", request);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const html = renderToStaticMarkup(withLocale(await feed("posts")));
    expect(request).toHaveBeenCalledTimes(3);
    expect(html).toContain(en.feed.failed);
    expect(html).not.toContain(en.feed.noPosts);
  });
});
