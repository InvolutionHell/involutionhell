import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium } from "playwright-core";

// 只在无凭据的本地生产构建中验收。后端、封面和站外脚本均由本进程提供。
const origin = process.argv[2];
const backend = process.env.BACKEND_URL;
const revision = process.env.IH_EXPECTED_REVISION;
for (const address of [origin, backend]) {
  assert.match(address ?? "", /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
  assert.ok(Number(new URL(address).port) > 0);
}
assert.notEqual(origin, backend);
assert.match(revision ?? "", /^[a-f0-9]{40}$/);
const manifest = JSON.parse(
  await readFile(".next/routes-manifest.json", "utf8"),
);
const rules = Object.values(manifest.rewrites).flat();
assert.ok(
  rules.length && rules.every((r) => r.destination.startsWith(backend + "/")),
  "需使用回环后端构建",
);

const fixtureId = randomUUID();
const links = ["ok", "unavailable"].map((kind, i) => ({
  id: 91 + i,
  host: kind + ".invalid",
  url: "https://" + kind + ".invalid/",
  ogTitle: "Cover " + kind,
  ogCover:
    i === 0
      ? "https://mmbiz.qpic.cn/test/cover.png"
      : "https://unavailable.invalid/cover.png",
  ogFetchFailed: false,
  status: "APPROVED",
  category: "other",
}));
const fixture = createServer((req, res) => {
  const url = new URL(req.url, backend);
  if (req.method !== "GET" || req.headers.cookie || req.headers.authorization) {
    res.writeHead(403).end();
    return;
  }
  const isLinks =
    url.pathname === "/api/community/links" &&
    url.searchParams.get("category")?.startsWith(fixtureId);
  res.writeHead(200, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify({ success: true, data: isLinks ? links : [] }));
});

let browser;
try {
  fixture.listen(Number(new URL(backend).port), "127.0.0.1");
  await once(fixture, "listening");
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
    args: ["--disable-background-networking"],
  });
  for (const lang of ["zh", "en"]) {
    const ctx = await browser.newContext({
      locale: lang === "en" ? "en-US" : "zh-CN",
      serviceWorkers: "block",
    });
    let coverRequests = 0;
    const errors = [];
    await ctx.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === origin) {
        // 打开助手会主动请求欢迎问题。拦截它，避免消耗同一进程内的限流测试额度。
        if (url.pathname === "/api/suggestions")
          return route.fulfill({ json: { questions: [] } });
        if (url.pathname === "/analytics/events")
          return route.fulfill({ status: 204 });
        if (url.pathname === "/api/chat") {
          errors.push("未提交问题时触发了模型请求");
          return route.abort("blockedbyclient");
        }
        return route.continue();
      }
      if (req.url() === links[0].ogCover) {
        coverRequests++;
        if (req.headers().referer) errors.push("向封面发送了来源");
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"><rect width="32" height="18" fill="blue"/></svg>',
        });
      }
      if (
        req.resourceType() === "script" &&
        ["www.googletagmanager.com", "umami.involutionhell.com"].includes(
          url.hostname,
        )
      ) {
        return route.fulfill({ contentType: "text/javascript", body: "" });
      }
      return route.abort("blockedbyclient");
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(13000);
    page.on("pageerror", () => errors.push("页面执行异常"));
    await page.addInitScript(() => {
      window.policyCheck = { loaded: false, evalCount: 0 };
      window.addEventListener("securitypolicyviolation", (event) => {
        if (
          event.effectiveDirective === "script-src" &&
          ["eval", "wasm-eval"].includes(event.blockedURI)
        )
          window.policyCheck.evalCount++;
      });
      // 资源的加载事件在文档捕获阶段可见，不会冒泡至窗口。
      document.addEventListener(
        "load",
        (event) => {
          if (
            event.target instanceof HTMLScriptElement &&
            event.target.src === location.origin + "/site-analytics.js"
          )
            window.policyCheck.loaded = true;
        },
        true,
      );
    });
    async function go(path) {
      const response = await page.goto(origin + "/" + lang + path, {
        waitUntil: "domcontentloaded",
      });
      assert.equal(response?.status(), 200);
      assert.equal(response.headers()["x-ih-revision"], revision);
      assert.ok(response.headers()["content-security-policy-report-only"]);
      await page.waitForFunction(() => window.policyCheck.loaded);
    }
    for (const path of ["/sso/authorize", "/login", "/docs?state=example"]) {
      await go(path);
      assert.equal(await page.locator("#ih-ga,#ih-umami").count(), 0);
    }
    await go("/docs/career/interview-prep/bq");
    await page.locator(".aui-modal-button").first().click();
    await page
      .locator(".aui-composer-input")
      .first()
      .waitFor({ state: "visible" });
    assert.equal(await page.locator("#ih-ga,#ih-umami").count(), 2);
    assert.equal(await page.evaluate(() => window.policyCheck.evalCount), 0);
    await go("/feed?tab=links&category=" + fixtureId + lang);
    const ok = page.getByRole("link", { name: links[0].ogTitle, exact: true });
    const failed = page.getByRole("link", {
      name: links[1].ogTitle,
      exact: true,
    });
    const img = ok.locator("img");
    await img.waitFor({ state: "visible" });
    assert.equal(
      await img.evaluate(async (el) => {
        await el.decode();
        return el.naturalWidth;
      }),
      32,
    );
    assert.equal(await img.getAttribute("referrerpolicy"), "no-referrer");
    await failed.getByText("U", { exact: true }).waitFor({ state: "visible" });
    assert.equal(await failed.locator("img").count(), 0);
    assert.equal(await failed.getAttribute("href"), links[1].url);
    assert.ok(coverRequests > 0);
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log(
      lang + " 授权入口、统计加载、文档助手、CSP 动态执行和封面回退验证通过。",
    );
  }
} finally {
  await browser?.close();
  fixture.close();
  fixture.closeAllConnections();
}
