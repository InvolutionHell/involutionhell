import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const origin = process.argv[2];
const backend = process.env.BACKEND_URL;
const revision = process.env.IH_EXPECTED_REVISION;
const dsn = new URL(
  "https://0123456789abcdef0123456789abcdef@sentry.invalid/42",
);
const endpoint = dsn.origin + "/api/42/envelope/";
const marker = randomUUID();
let browser;
let stage = "隔离环境";

try {
  for (const address of [origin, backend]) {
    assert.match(address ?? "", /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
    assert.ok(Number(new URL(address).port) > 0);
  }
  assert.notEqual(origin, backend);
  assert.match(revision ?? "", /^[a-f0-9]{40}$/);
  assert.equal(process.env.SENTRY_DSN, "");
  assert.equal(process.env.NEXT_PUBLIC_SENTRY_DSN, dsn.href);
  const manifest = JSON.parse(
    await readFile(".next/routes-manifest.json", "utf8"),
  );
  const rules = Object.values(manifest.rewrites).flat();
  assert.ok(
    rules.length && rules.every((r) => r.destination.startsWith(backend + "/")),
  );

  stage = "浏览器启动";
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
    args: [
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
  });
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const envelopes = [];
  await ctx.routeWebSocket("**/*", (socket) => socket.close());
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin) return route.continue();
    // 虚构的接收端只在浏览器内应答，不发送任何统计数据。
    if (
      url.origin + url.pathname !== endpoint ||
      url.searchParams.get("sentry_key") !== dsn.username ||
      !["POST", "OPTIONS"].includes(req.method())
    ) {
      return route.abort("blockedbyclient");
    }
    if (req.method() === "POST") envelopes.push(req.postData() ?? "");
    return route.fulfill({
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "content-type, sentry-trace, baggage",
      },
      json: {},
    });
  });

  stage = "构建版本和 CSP";
  const page = await ctx.newPage();
  page.setDefaultTimeout(13000);
  const response = await page.goto(origin + "/zh/privacy?state=" + marker, {
    waitUntil: "domcontentloaded",
  });
  assert.equal(response?.status(), 200);
  assert.equal(response.headers()["x-ih-revision"], revision);
  const policy = response.headers()["content-security-policy-report-only"];
  const connect = policy
    .split(/;\s*/)
    .find((rule) => rule.startsWith("connect-src "));
  assert.ok(
    connect?.split(/\s+/).includes(dsn.origin) &&
      !policy.includes(dsn.username),
  );

  stage = "浏览器错误捕获";
  // 等待 SDK 接管全局异常。会话和性能采样不保证产生网络请求。
  await page.waitForFunction(
    () => window.onerror?.__SENTRY_INSTRUMENTED__ === true,
  );
  await Promise.all([
    page.waitForEvent("pageerror", (error) => error.message.includes(marker)),
    page.waitForResponse(
      (res) =>
        res.url().startsWith(endpoint + "?") &&
        res.request().postData()?.includes('"type":"event"'),
    ),
    page.evaluate((message) => {
      setTimeout(() => {
        throw new TypeError(message);
      }, 0);
    }, marker),
  ]);
  await page.waitForLoadState("networkidle");

  stage = "错误去重和隐私过滤";
  const events = [];
  for (const body of envelopes) {
    assert.ok(!body.includes(marker));
    // 当前未启用回放或附件，信封首行后依次为条目头和 JSON 内容。
    const lines = body.split("\n");
    for (let i = 1; i < lines.length; i += 2) {
      if (JSON.parse(lines[i]).type === "event")
        events.push(JSON.parse(lines[i + 1]));
    }
  }
  assert.equal(events.length, 1);
  assert.equal(events[0].exception.values[0].type, "TypeError");
  console.log("Sentry 浏览器端仅捕获一次合成异常，未携带测试隐私标记。");
} catch {
  // 不向 CI 日志写入异常正文、请求地址、环境变量或上报数据。
  console.error(`Sentry ${stage}验收失败`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
