import { readFileSync, statSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { docFiles } from "./fixtures/doc-files";
import { renderDocCard } from "@/app/og/docs/card";
import { getDocLocale, source } from "@/lib/source";
import { docCard } from "@/lib/doc-card";
import {
  dynamic,
  dynamicParams,
  generateStaticParams,
  GET,
} from "@/app/og/docs/[image]/route";

vi.mock("@/.source", () => ({
  docs: { toFumadocsSource: () => ({ files: docFiles }) },
}));

afterEach(() => vi.unstubAllGlobals());

function requestCard(image: string) {
  return GET(new Request(`https://example.org/og/docs/${image}`), {
    params: Promise.resolve({ image }),
  });
}

// 两份本地字体都用 TrueType cmap 格式 4。直接检查字形编号，避免只检查截断后的渲染结果。
function glyphChecker(path: string) {
  const font = readFileSync(path);
  const u16 = (offset: number) => font.readUInt16BE(offset);
  const table = font.indexOf("cmap", 12, "ascii");
  const cmap = font.readUInt32BE(table + 8);
  const format = cmap + font.readUInt32BE(cmap + 8);
  expect(u16(format)).toBe(4);
  const segments = u16(format + 6) / 2;
  const end = format + 14;
  const start = end + 2 * segments + 2;
  const delta = start + 2 * segments;
  const range = delta + 2 * segments;
  return (char: string) => {
    const code = char.codePointAt(0)!;
    for (let i = 0; i < 2 * segments; i += 2) {
      if (code > u16(end + i)) continue;
      const diff = code - u16(start + i);
      if (diff < 0) return false;
      const offset = u16(range + i);
      const glyph = offset ? u16(range + i + offset + 2 * diff) : code;
      return glyph !== 0 && ((glyph + u16(delta + i)) & 0xffff) !== 0;
    }
    return false;
  };
}

describe("文档分享图", () => {
  it("按真实译本生成静态图，回退页复用原图，拒绝未知图片", async () => {
    expect(dynamic).toBe("force-static");
    expect(dynamicParams).toBe(false);
    const images = new Set(generateStaticParams().map(({ image }) => image));
    const originals = new Set<string>();
    for (const { language, pages } of source.getLanguages()) {
      for (const page of pages) {
        const card = docCard(page);
        if (!card) continue;
        expect(card.locale).toBe(getDocLocale(page.path));
        expect(new URL(card.image.url).pathname).toBe(
          "/og/docs/" + card.filename,
        );
        expect(images.has(card.filename)).toBe(true);
        if (card.locale === language) {
          expect(originals.has(card.filename)).toBe(false);
          originals.add(card.filename);
        } else {
          expect(card).toEqual(
            docCard(source.getPage(page.slugs, card.locale)!),
          );
        }
      }
    }
    expect(originals.size).toBeGreaterThan(0);
    expect(images).toEqual(originals);
    expect((await requestCard("unknown.png")).status).toBe(404);
  });

  it("隐藏、草稿和空白页面不产图，译本以 docId 匹配署名", () => {
    const page = {
      path: "guide.en.mdx",
      slugs: ["guide"],
      data: { title: "Guide" },
    };
    for (const fields of [{ title: " " }, { hidden: true }, { draft: true }]) {
      expect(
        docCard({ ...page, data: { ...page.data, ...fields } }),
      ).toBeNull();
    }
    expect(docCard({ ...page, slugs: [] })).toBeNull();
    const credited = source
      .getPages("en")
      .find(
        (entry) =>
          getDocLocale(entry.path) === "en" &&
          entry.data.docId &&
          docCard(entry)?.credit,
      );
    expect(credited).toBeDefined();
    const withCredit = docCard({
      ...page,
      data: { ...page.data, docId: credited!.data.docId },
    })!;
    expect(withCredit.credit).toMatch(/^[@#]/);
    expect(withCredit.filename).not.toBe(docCard(page)?.filename);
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
    const geist = glyphChecker(
      "node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf",
    );
    const droid = glyphChecker("app/fonts/DroidSansFallback-subset.ttf");
    expect([...chars].filter((char) => !geist(char) && !droid(char))).toEqual(
      [],
    );

    const card = renderDocCard(
      docCard({
        path: "learn/index.mdx",
        slugs: ["learn", "index"],
        data: { title: Array.from(chars).join("") },
      })!,
    );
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
