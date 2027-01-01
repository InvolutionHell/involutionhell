import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import parser from "next/dist/compiled/node-html-parser/index.js";

// 和 verify-browser-session.mjs 串行运行，临时复用同一个回环后端端口。
const host = "127.0.0.1";
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
function portOf(value) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(value);
  assert.ok(match && Number(match[1]) <= 65535, "仅接受 http://127.0.0.1:端口");
  return Number(match[1]);
}

async function checkBuild(backend) {
  const manifest = await readJson(".next/routes-manifest.json");
  const rules = Object.values(manifest.rewrites).flat();
  assert.ok(
    rules.every((rule) => rule.destination.startsWith(backend + "/")),
    "构建包含非回环转发",
  );
  for (const source of ["/api/community/links", "/api/user-center/:path*"]) {
    const matches = rules.filter((rule) => rule.source === source);
    assert.ok(
      matches.length === 1 && matches[0].destination === backend + source,
      "构建的假后端不匹配 " + source,
    );
  }
}

// 每次执行使用新分类和用户名，不清缓存也能在同一构建上重复运行。
const id = randomUUID().replaceAll("-", "");
const probe = "/api/community/links?category=probe" + id;
const counts = { recover: 0, fail: 0, user: 0, down: 0, missing: 0 };
const gate = Promise.withResolvers();
function mockBackend(backend) {
  return createServer(async (req, res) => {
    const reply = (status, data = null) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: status === 200, data }));
    };
    const headers = req.headers;
    if (
      req.method !== "GET" ||
      headers.cookie ||
      headers.authorization ||
      headers.satoken ||
      headers["x-satoken"]
    )
      return reply(403);
    if (req.url === probe) return reply(200, id);
    const url = new URL(req.url, backend);
    if (url.pathname === "/api/community/links") {
      const category = url.searchParams.get("category");
      if (category === "recover" + id) {
        if (++counts.recover === 1) {
          // 首次响应必须等到页面骨架已经发给客户端。
          await gate.promise;
          return reply(503);
        }
        return reply(200, []);
      }
      if (category === "fail" + id) {
        counts.fail++;
        return reply(503);
      }
    }
    for (const mode of ["user", "down", "missing"]) {
      const username = mode + id.slice(0, 16);
      if (url.pathname !== "/api/user-center/profile/" + username) continue;
      counts[mode]++;
      if (mode === "missing") return reply(404);
      if (mode === "down" || counts[mode] === 1) return reply(503);
      return reply(200, {
        user: {
          id: 17,
          username,
          displayName: "Example " + username,
          avatarUrl: null,
          githubId: null,
        },
        preferences: {},
      });
    }
    if (url.pathname === "/api/user-center/github/repos/user" + id.slice(0, 16))
      return reply(200, []);
    return reply(404);
  });
}

// 用 HTML 解析器读取页面节点，避免把序列化翻译和数据当成用户可见的内容。
function markup(text) {
  const root = parser.parse(text);
  for (const node of root.querySelectorAll("script, style")) node.remove();
  return root;
}
async function verify(origin) {
  const get = (path) =>
    fetch(origin + path, {
      credentials: "omit",
      redirect: "error",
      headers: { accept: "text/html", "accept-encoding": "identity" },
      signal: AbortSignal.timeout(15_000),
    });
  const ping = await get(probe);
  assert.ok(
    ping.ok && (await ping.json()).data === id,
    "运行实例未转发到当前假后端",
  );
  const en = await readJson("messages/en.json");
  const zh = await readJson("messages/zh.json");
  const stream = await get("/zh/feed?tab=links&category=recover" + id);
  assert.equal(stream.status, 200);
  let text = "",
    early = false;
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    if (!early && text.includes("</ul>")) {
      const html = markup(text);
      const lists = html.querySelectorAll("ul");
      if (
        html
          .querySelectorAll('[role="status"]')
          .some((el) => el.text.includes(zh.loading.feed)) &&
        lists.some((list) => list.querySelectorAll("li").length === 6)
      ) {
        assert.ok(
          html.querySelector('[class~="motion-safe:animate-pulse"]'),
          "缺少可访问的加载骨架",
        );
        early = true;
        gate.resolve();
      }
    }
  }
  const recovered = markup(text);
  const failed = await get("/en/feed?tab=links&category=fail" + id);
  const failure = markup(await failed.text());
  let profileRecovered = false;
  for (const mode of ["user", "down", "missing"]) {
    const username = mode + id.slice(0, 16);
    const res = await get("/en/u/" + username);
    const html = markup(await res.text());
    // 流式页面已发出骨架时，后续错误无法再改变 HTTP 状态。
    if (mode === "user") {
      assert.ok([200, 500].includes(res.status), "个人页响应异常");
      profileRecovered =
        res.ok &&
        html
          .querySelectorAll("h1")
          .some((el) => el.text.trim() === "Example " + username) &&
        html.text.includes("(@" + username + ")");
    } else {
      assert.ok(
        [200, mode === "missing" ? 404 : 500].includes(res.status),
        "异常状态不正确 " + mode,
      );
      assert.ok(
        !html.text.includes("Example " + username),
        "异常时误显示个人资料",
      );
    }
  }
  assert.deepEqual(
    counts,
    { recover: 2, fail: 3, user: 2, down: 3, missing: 1 },
    "实际后端 GET 次数不符 " + JSON.stringify(counts),
  );
  assert.ok(
    early &&
      recovered.text.includes(zh.feed.empty) &&
      !recovered.querySelector('[role="alert"]'),
    "分享墙未从首屏骨架恢复为空列表",
  );
  assert.ok(
    failed.ok &&
      failure
        .querySelectorAll('[role="alert"]')
        .some((el) => el.text.includes(en.feed.failed)) &&
      !failure.text.includes(en.feed.empty),
    "分享墙持续失败时未显示正确提示",
  );
  assert.ok(profileRecovered, "个人页元数据或正文未恢复");
  const hot = await get("/en/rank?tab=hot&window=7d");
  const rank = markup(await hot.text());
  assert.ok(
    hot.ok &&
      rank
        .querySelectorAll('[role="status"]')
        .some((el) => el.text.includes(en.loading.hotDocs)),
    "热门文档缺少加载提示",
  );
  console.log(
    "首屏骨架与 GET 请求次数验证通过。分享墙和个人页遇到 503 后恢复均为 2 次，持续失败均为 3 次，个人页 404 仅 1 次。",
  );
}

assert.equal(
  process.argv.length,
  3,
  "用法：node scripts/verify-ssr-retries.mjs http://127.0.0.1:端口",
);
const port = portOf(process.argv[2]);
const backendPort = portOf(process.env.BACKEND_URL);
assert.notEqual(port, backendPort, "站点和假后端须使用不同端口");
const backend = "http://" + host + ":" + backendPort;
await checkBuild(backend);
const server = mockBackend(backend);
try {
  server.listen(backendPort, host);
  await once(server, "listening");
  await verify("http://" + host + ":" + port);
} finally {
  gate.resolve();
  if (server.listening) {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
}
