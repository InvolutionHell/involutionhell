import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 只有静态路由产物能证明真实 MDX 加载器和分词器都参与了构建。
const root = process.argv[2] ?? ".next";
const read = (name) => JSON.parse(readFileSync(join(root, name), "utf8"));
const { routes } = read("prerender-manifest.json");
for (const locale of ["zh", "en"]) {
  const route = `/search.${locale}.json`;
  assert.ok(routes[route], route + " 不是静态路由");
  const data = read(`server/app${route}.body`);
  assert.equal(data.type, "advanced");
  const entries = Object.values(data.docs.docs);
  assert.equal(entries.length, data.docs.count);
  const pages = entries.filter(({ type }) => type === "page");
  const ids = new Set(pages.map(({ url }) => url));
  assert.ok(ids.size > 0, route + " 文档索引为空");
  assert.equal(ids.size, pages.length, route + " 有重复文档");
  for (const page of pages) {
    assert.ok(page.content.trim(), page.url + " 标题为空");
    assert.ok(
      page.url.startsWith(`/${locale}/docs/`) || page.url === `/${locale}/docs`,
      page.url + " 属于其他语言",
    );
  }
  for (const entry of entries) {
    assert.ok(ids.has(entry.page_id), entry.id + " 无对应文档");
  }
  console.log(
    `${route} 静态索引包含 ${ids.size} 篇文档、${entries.length} 条记录`,
  );
}
