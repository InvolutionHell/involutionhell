import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import html from "next/dist/compiled/node-html-parser/index.js";

// 在 pnpm build 后直接检查 Next 的静态产物，不访问链接中的站点。
const dir = process.argv[2] ?? ".next";
const { routes } = JSON.parse(
  readFileSync(join(dir, "prerender-manifest.json"), "utf8"),
);
const read = (path) => readFileSync(join(dir, "server/app", path), "utf8");
const head = (path) => html.parse(read(path + ".html").split("</head>", 1)[0]);

for (const [locale, path, language] of [
  ["zh", "/rss.xml", "zh-CN"],
  ["en", "/rss.en.xml", "en"],
]) {
  assert.equal(
    routes[path]?.initialRevalidateSeconds,
    false,
    path + " 未静态生成",
  );
  assert.match(
    routes[path].initialHeaders?.["content-type"] ?? "",
    /^application\/rss\+xml\b/i,
  );
  const xml = read(path + ".body");
  assert.match(
    xml,
    /^<\?xml version="1.0" encoding="UTF-8"\?>\s*<rss version="2.0"/,
  );
  assert.ok(xml.includes(`<language>${language}</language>`));
  const self = new URL(xml.match(/<atom:link href="([^"]+)" rel="self"/)?.[1]);
  assert.equal(self.pathname, path);
  const feed = head("/" + locale).querySelector(
    `link[rel="alternate"][type="application/rss+xml"][href="${path}"]`,
  );
  assert.ok(
    feed && !feed.hasAttribute("hreflang"),
    path + " 未正确声明订阅入口",
  );
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
  assert.equal(items.length, 20);
  let previous = Infinity;
  const links = new Set();
  for (const [, item] of items) {
    const link = new URL(item.match(/<link>([^<]+)<\/link>/)?.[1]);
    assert.equal(link.origin, self.origin);
    assert.ok(link.pathname.startsWith(`/${locale}/docs/`));
    assert.ok(!links.has(link.href), link.href + " 重复");
    links.add(link.href);
    assert.ok(item.includes(`<guid isPermaLink="true">${link.href}</guid>`));
    assert.match(item, /<title>[^<]+<\/title>/);
    assert.match(item, /<description>[^<]+<\/description>/);
    const time = Date.parse(item.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1]);
    assert.ok(time <= previous, link.href + " 日期无效或顺序错误");
    previous = time;
    const canonical = head(link.pathname).querySelector(
      'link[rel="canonical"]',
    );
    assert.equal(
      canonical?.getAttribute("href"),
      link.href,
      link.pathname + " 不是原文地址",
    );
  }
  console.log(`${path} 已静态生成，${links.size} 条原文链接通过核验`);
}
