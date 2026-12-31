import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { DefaultChatTransport } from "ai";
import { readFile } from "node:fs/promises";

// 仅测试本地启动的无凭据生产构建。模型服务和身份均使用临时回环夹具。
const origin = process.argv[2] ?? "";
const revision = process.env.IH_EXPECTED_REVISION ?? "";
const backend = process.env.BACKEND_URL ?? "";
const loopback = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/;
for (const url of [origin, backend]) {
  const port = loopback.exec(url)?.[1];
  assert.ok(port && Number(port) <= 65535, "只接受回环地址");
}
assert.match(revision, /^[0-9a-f]{40}$/);
assert.ok(
  !Object.keys(process.env).some(
    (key) =>
      /^(UPSTASH_REDIS_REST_|KV_REST_API_)/.test(key) &&
      process.env[key]?.trim(),
  ),
  "仅限未连接 Redis 的独立实例",
);
for (const name of [
  "ZHIPU_API_KEY",
  "OPENAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
]) {
  assert.ok(!process.env[name]?.trim(), "只能在无模型密钥环境验收");
}
const manifest = JSON.parse(
  await readFile(".next/routes-manifest.json", "utf8"),
);
const rewrites = Object.values(manifest.rewrites).flat();
assert.ok(
  rewrites.length &&
    rewrites.every((rule) => rule.destination.startsWith(backend + "/")),
  "需要隔离的回环后端",
);
const ready = await fetch(origin + "/site.webmanifest", {
  redirect: "error",
  signal: AbortSignal.timeout(5000),
});
assert.equal(ready.status, 200);
assert.equal(ready.headers.get("x-ih-revision"), revision);

async function check(path, expected, hasImage = false) {
  const messages = hasImage
    ? [
        {
          role: "user",
          parts: [
            {
              type: "file",
              mediaType: "image/png",
              url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            },
          ],
        },
      ]
    : [];
  const res = await fetch(origin + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "openai", messages }),
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  });
  assert.equal(res.headers.get("x-ih-revision"), revision);
  assert.equal(res.status, expected, path);
  const body = await res.json();
  if (expected === 400) {
    assert.match(body.error, /API key is required/i);
    return;
  }
  assert.equal(body.code, "rate_limited");
  assert.ok(
    Number.isInteger(body.retryAfter) &&
      body.retryAfter > 0 &&
      body.retryAfter <= 60,
  );
  assert.equal(res.headers.get("retry-after"), String(body.retryAfter));
  assert.equal(res.headers.get("x-ratelimit-limit"), hasImage ? "5" : "10");
  assert.equal(res.headers.get("x-ratelimit-remaining"), "0");
  assert.ok(Number(res.headers.get("x-ratelimit-reset")) > Date.now());
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
}

// 在同一构建上验证匿名限流和合成登录会话。后端仅在临时回环端口上响应，不调用模型。
async function verifyRetrieval() {
  const token = randomUUID(),
    privateValue = randomUUID(),
    calls = [];
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.satoken !== token) return res.writeHead(401).end();
      if (req.url === "/auth/me" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            data: {
              id: 17,
              username: "ci-assistant",
              enabled: true,
              roles: ["user"],
              permissions: [],
            },
          }),
        );
      }
      if (req.url !== "/openai/responses/stream" || req.method !== "POST")
        return res.writeHead(404).end();
      let text = "";
      req.setEncoding("utf8");
      for await (const chunk of req) text += chunk;
      calls.push({
        input: JSON.parse(text),
        clean:
          !text.includes(privateValue) &&
          !text.includes(token) &&
          !req.headers.cookie &&
          !req.headers["x-satoken"],
      });
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.write('0:"合成"\n');
      res.end('0:"回复"\n');
    } catch {
      res.writeHead(400).end();
    }
  });
  try {
    server.listen(Number(new URL(backend).port), "127.0.0.1");
    await once(server, "listening");
    const same = { origin, "sec-fetch-site": "same-origin" };
    const session = await fetch(origin + "/api/browser-session", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        ...same,
        "content-type": "application/json",
        "x-ih-session": "1",
      },
      body: JSON.stringify({ action: "exchange", token }),
    });
    assert.equal(session.status, 200);
    assert.equal(session.headers.get("x-ih-revision"), revision);
    const { marker } = await session.json();
    const sessionHeader = session.headers
      .getSetCookie()
      .find((v) => v.startsWith("ih-local-session="));
    assert.ok(
      sessionHeader?.includes("HttpOnly") && marker?.startsWith("ih1."),
    );
    const cookie = sessionHeader.split(";")[0];
    let fixedSystem;
    for (const [locale, question] of [
      ["zh", "行为面"],
      ["en", "Behavioral Interview"],
    ]) {
      const client = new DefaultChatTransport({
        api: origin + "/api/chat",
        headers: { ...same, cookie, "x-satoken": marker },
        body: {
          provider: "intern",
          system: privateValue,
          pageContext: { locale, title: privateValue, content: privateValue },
        },
        fetch: async (url, init) => {
          const response = await fetch(url, { ...init, redirect: "error" });
          assert.equal(response.status, 200);
          assert.equal(response.headers.get("x-ih-revision"), revision);
          return response;
        },
      });
      const stream = await client.sendMessages({
        trigger: "submit-message",
        chatId: "fixture",
        messageId: undefined,
        abortSignal: AbortSignal.timeout(16000),
        messages: [
          {
            id: randomUUID(),
            role: "user",
            parts: [{ type: "text", text: question }],
          },
        ],
      });
      let reply = "";
      for await (const chunk of stream) {
        assert.notEqual(chunk.type, "error");
        if (chunk.type === "text-delta") reply += chunk.delta;
      }
      assert.equal(reply, "合成回复");
      const request = calls.at(-1);
      assert.ok(
        request?.clean,
        "不应在代理请求中携带客户端页面、偏好、会话或额外令牌",
      );
      const messages = request.input.messages;
      assert.deepEqual(
        messages.map((m) => m.role),
        ["system", "user"],
      );
      fixedSystem ??= messages[0].content;
      assert.equal(messages[0].content, fixedSystem);
      assert.ok(!fixedSystem.includes("/docs/"), "不得提升检索资料的权限");
      const evidence = messages[1].content;
      assert.ok(evidence.endsWith(question));
      assert.ok(
        evidence.includes("/" + locale + "/docs/career/interview-prep/bq"),
        locale + " 未命中站内公开文档",
      );
    }
    assert.equal(calls.length, 2);
    console.log(
      "临时会话、双语文档检索、固定系统消息、纯文本转发和浏览器流式协议通过验证。",
    );
  } finally {
    if (server.listening) {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    }
  }
}

await verifyRetrieval();
// 上方两次有身份的问答与下方八次匿名请求共享同一地址的文本额度。
for (let i = 0; i < 4; i++) {
  await check("/api/chat", 400);
  await check("/api/suggestions", 400);
}
await check("/api/chat", 429);
await check("/api/suggestions", 429);
for (let i = 0; i < 5; i++) await check("/api/chat", 400, true);
await check("/api/chat", 429, true);
console.log(
  "聊天和建议共用的 10 次文本额度、独立的 5 次图片额度及 429 响应通过验证。",
);
