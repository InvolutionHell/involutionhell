import { statSync } from "node:fs";
import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderDocCard } from "@/app/og/docs/card";
import { source } from "@/lib/source";
import { docCardImage } from "@/lib/doc-card";
import {
  dynamic,
  dynamicParams,
  generateStaticParams,
  GET,
} from "@/app/og/docs/[image]/route";

vi.mock("@/.source", () => ({
  docs: {
    toFumadocsSource: () => ({
      files: () =>
        fg.sync("**/*.{md,mdx}", { cwd: "content/docs" }).map((path) => ({
          type: "page",
          path,
          data: matter.read(join("content/docs", path)).data,
        })),
    }),
  },
}));

afterEach(() => vi.unstubAllGlobals());

function requestCard(image: string) {
  return GET(new Request(`https://example.org/og/docs/${image}`), {
    params: Promise.resolve({ image }),
  });
}

describe("文档分享图", () => {
  it("与双语文档的 SSG 路径一一对应，拒绝未知图片", async () => {
    expect(dynamic).toBe("force-static");
    expect(dynamicParams).toBe(false);
    const images = new Set(generateStaticParams().map(({ image }) => image));
    const pages = source
      .generateParams("slug", "lang")
      .map(({ slug, lang }) => {
        const page = source.getPage(slug as string[], lang as string)!;
        return docCardImage(lang as string, page.slugs, page.data.title);
      });
    expect(pages.length).toBeGreaterThan(0);
    expect(images.size).toBe(pages.length);
    for (const { url } of pages) {
      expect(new URL(url).pathname).toMatch(/^\/og\/docs\/[a-f0-9]+\.png$/);
      expect(images.has(url.split("/").pop()!)).toBe(true);
    }
    expect((await requestCard("unknown.png")).status).toBe(404);
  });

  it("本地字体可离线渲染中英文标题", async () => {
    const localFetch = globalThis.fetch;
    const external = vi
      .fn()
      .mockRejectedValue(new Error("unexpected network request"));
    vi.stubGlobal("fetch", (url: string) =>
      String(url).startsWith("data:") ? localFetch(url) : external(url),
    );
    const labels = source
      .getLanguages()
      .flatMap(({ pages }) =>
        pages.flatMap((page) => [
          page.data.title,
          ...page.slugs.slice(0, -1).map(decodeURIComponent),
        ]),
      );
    const chars = new Set(labels.join(""));

    const card = renderDocCard("zh", {
      path: "index.mdx",
      slugs: ["learn", "index"],
      data: { title: Array.from(chars).join("") },
    });
    await card.arrayBuffer();
    const response = await requestCard(generateStaticParams()[0].image);
    expect(response.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await response.arrayBuffer());
    expect(external).not.toHaveBeenCalled();
    expect(png.toString("ascii", 1, 4)).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(
      statSync("app/fonts/DroidSansFallback-subset.ttf").size,
    ).toBeLessThan(2_000_000);
  }, 30000);
});
