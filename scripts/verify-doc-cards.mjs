import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import html from "next/dist/compiled/node-html-parser/index.js";

// 在 pnpm build 后逐页核对预渲染 HTML 与图片，不请求线上或本地服务。
const dir = process.argv[2] ?? ".next";
const { routes } = JSON.parse(
  readFileSync(join(dir, "prerender-manifest.json"), "utf8"),
);
const read = (path) => readFileSync(join(dir, "server/app", path));
const images = Object.keys(routes).filter((path) =>
  path.startsWith("/og/docs/"),
);
assert.ok(images.length, "没有预渲染文档卡片");
for (const image of images) {
  assert.match(image, /^\/og\/docs\/[a-f0-9]{64}\.png$/);
  assert.equal(routes[image].initialRevalidateSeconds, false, image);
  assert.equal(routes[image].initialHeaders?.["content-type"], "image/png");
  const png = read(image + ".body");
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
}

const byCanonical = new Map();
const docs = Object.keys(routes).filter((path) =>
  /^\/(zh|en)\/docs\/.+/.test(path),
);
for (const path of docs) {
  const head = html.parse(
    read(path + ".html")
      .toString("utf8")
      .split("</head>", 1)[0],
  );
  const meta = (key) =>
    head
      .querySelector(
        `meta[${key.startsWith("og:") ? "property" : "name"}="${key}"]`,
      )
      ?.getAttribute("content");
  const canonical = new URL(
    head.querySelector('link[rel="canonical"]')?.getAttribute("href"),
  );
  assert.equal(meta("og:url"), canonical.href, path);
  assert.equal(
    meta("og:locale"),
    canonical.pathname.startsWith("/zh/") ? "zh_CN" : "en_US",
    path,
  );
  const image = new URL(meta("og:image"));
  assert.equal(image.origin, canonical.origin, path);
  assert.equal(meta("twitter:image"), image.href, path);
  assert.equal(meta("twitter:card"), "summary_large_image", path);
  assert.equal(meta("og:image:alt"), meta("og:title"), path);
  assert.equal(meta("og:image:width"), "1200", path);
  assert.equal(meta("og:image:height"), "630", path);
  if (byCanonical.has(canonical.href))
    assert.equal(byCanonical.get(canonical.href), image.pathname, path);
  byCanonical.set(canonical.href, image.pathname);
}
assert.equal(byCanonical.size, images.length, "独立文章与静态图片数量不同");
assert.deepEqual(
  new Set(byCanonical.values()),
  new Set(images),
  "文档引用了不存在或重复的分享图",
);
console.log(`${docs.length} 个文档页、${images.length} 张静态分享图通过核验`);
