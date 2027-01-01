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

const analyticsScripts = new Map([
  ["https://www.googletagmanager.com/gtag/js?id=G-ED4GVN8YVW", "ga"],
  ["https://umami.involutionhell.com/script.js", "umami"],
]);
const analyticsHosts = new Set(
  Array.from(analyticsScripts.keys(), (src) => new URL(src).hostname),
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
    const requests = { ga: 0, umami: 0 };
    let expectedRequests = 0;
    const errors = [];
    await ctx.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === origin) {
        // 自托管站点没有 Vercel 采集端点，任何页面都不应请求其脚本或发送指标。
        if (url.pathname.startsWith("/_vercel/speed-insights/")) {
          errors.push("自托管页面请求了 Vercel 性能采集");
          return route.abort("blockedbyclient");
        }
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
      // 仅替换两个精确匹配的统计脚本，Giscus 等其他站外资源仍一律拦截。
      if (analyticsHosts.has(url.hostname)) {
        const provider = analyticsScripts.get(req.url());
        if (
          !provider ||
          req.method() !== "GET" ||
          req.resourceType() !== "script"
        ) {
          errors.push("统计脚本地址或请求类型异常");
          return route.abort("blockedbyclient");
        }
        requests[provider]++;
        return route.fulfill({
          contentType: "text/javascript",
          body: `window.policyCheck.executed.${provider}++;`,
        });
      }
      return route.abort("blockedbyclient");
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(13000);
    page.on("pageerror", () => errors.push("页面执行异常"));
    await page.addInitScript(() => {
      window.policyCheck = {
        loaded: false,
        evalCount: 0,
        executed: { ga: 0, umami: 0 },
      };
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
    async function go(path, expected) {
      const response = await page.goto(origin + "/" + lang + path, {
        waitUntil: "domcontentloaded",
      });
      assert.equal(response?.status(), 200);
      assert.equal(response.headers()["x-ih-revision"], revision);
      assert.ok(response.headers()["content-security-policy-report-only"]);
      await checkAnalytics(expected);
    }
    async function checkAnalytics(expected) {
      // 每次整页导航重置执行计数。请求总数跨页累计，避免漏掉上一页迟到的请求。
      await page.waitForFunction((minimum) => {
        const { loaded, executed } = window.policyCheck;
        return loaded && executed.ga >= minimum && executed.umami >= minimum;
      }, expected);
      // 先检查同步插入的节点，避免敏感页的脚本仍在排队时误判为零次请求。
      assert.equal(
        await page.locator("script#ih-ga, script#ih-umami").count(),
        expected * 2,
      );
      assert.equal(
        await page.locator('script[src*="/_vercel/speed-insights/"]').count(),
        0,
        "自托管构建加载了 Vercel 性能脚本",
      );
      assert.deepEqual(await page.evaluate(() => window.policyCheck.executed), {
        ga: expected,
        umami: expected,
      });
      expectedRequests += expected;
      assert.deepEqual(requests, {
        ga: expectedRequests,
        umami: expectedRequests,
      });
    }
    for (const path of [
      "/sso/authorize",
      "/login",
      "/settings",
      "/docs?state=example",
      "/docs?code=example",
    ]) {
      await go(path, 0);
    }
    // 用中英文文档中的实际长公式验证小屏布局。整页不能横移，公式本身仍要能滚动读完。
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 375, height: 812 });
    await go("/docs/learn/ai/multimodal/VAE", 1);
    const math = await page.evaluate(async () => {
      await document.fonts.ready;
      const formulas = document.querySelectorAll(".prose .katex-display");
      let wide = 0;
      let scrollable = 0;
      for (const block of formulas) {
        if (block.scrollWidth <= block.clientWidth + 1) continue;
        wide++;
        block.scrollLeft = block.scrollWidth;
        if (
          ["auto", "scroll"].includes(getComputedStyle(block).overflowX) &&
          block.scrollLeft + block.clientWidth >= block.scrollWidth - 1
        )
          scrollable++;
        block.scrollLeft = 0;
      }
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        errors: document.querySelectorAll(".katex-error").length,
        wide,
        scrollable,
      };
    });
    assert.equal(math.errors, 0);
    assert.ok(math.overflow <= 1, "长公式撑宽了移动端文档");
    assert.ok(math.wide > 0, "未覆盖超出正文宽度的公式");
    assert.equal(math.scrollable, math.wide, "公式末尾无法横向滚动查看");
    await page.setViewportSize(desktop);

    await go("/docs/career/interview-prep/bq", 1);
    await page.locator(".aui-modal-button").first().click();
    await page
      .locator(".aui-composer-input")
      .first()
      .waitFor({ state: "visible" });
    assert.equal(await page.evaluate(() => window.policyCheck.evalCount), 0);
    await go("/feed?tab=links&category=" + fixtureId + lang, 1);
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

    // 仅在当前页面模拟会话和只读设置，不使用凭据。通过真实菜单从公开页进入设置。
    await page.route(origin + "/api/browser-session", (route) => {
      const req = route.request();
      if (req.method() !== "POST" || req.postDataJSON()?.action !== "current")
        return route.fulfill({ status: 403 });
      return route.fulfill({
        json: {
          marker: "ih1." + "a".repeat(64),
          user: {
            id: 17,
            username: "local-ui",
            enabled: true,
            roles: ["user"],
          },
        },
      });
    });
    await page.route(origin + "/api/user-center/**", (route) => {
      const req = route.request();
      if (req.method() !== "GET") return route.fulfill({ status: 403 });
      return route.fulfill({
        json: {
          success: true,
          data: req.url().endsWith("/preferences") ? {} : [],
        },
      });
    });
    await go("/privacy", 1);
    await page.evaluate(() => {
      window.policyCheck.fromPublic = true;
    });
    const menu = page.locator('summary[aria-label="Account menu"]').first();
    await menu.click();
    await page
      .locator('a[data-umami-event="user_menu_settings_click"]')
      .first()
      .click();
    await page.waitForURL(origin + "/" + lang + "/settings");
    await page
      .getByRole("heading", { name: "Settings", exact: true })
      .waitFor();
    await menu.waitFor();
    assert.equal(
      await page.evaluate(() => window.policyCheck.fromPublic),
      undefined,
      "设置页沿用了公开页文档",
    );
    await checkAnalytics(0);
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log(
      lang +
        " 敏感入口及菜单进入的设置页无统计，公开页 GA、Umami 各请求和执行一次，移动端公式、文档助手、CSP 动态执行和封面回退验证通过。",
    );
  }
} finally {
  await browser?.close();
  fixture.close();
  fixture.closeAllConnections();
}
