import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, request } from "node:http";

// 仅验证本机生产构建。不解析域名、不跟随重定向、不读取浏览器凭据。
const host = "127.0.0.1";
const sessionPath = "/api/browser-session";
const testId = randomUUID();
const token = randomUUID();
const privateValue = randomUUID();
const profile = {
  id: 17,
  username: "ci-session",
  enabled: true,
  roles: ["user"],
  permissions: ["posts:write"],
};

class VerificationError extends Error {}
function check(ok, message) {
  if (!ok) throw new VerificationError(message);
}

function portOf(value) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(value);
  check(match && Number(match[1]) <= 65535, "地址须为 http://127.0.0.1:端口");
  return Number(match[1]);
}

async function verifyBuild(backend) {
  const manifest = JSON.parse(
    await readFile(".next/routes-manifest.json", "utf8"),
  );
  const rules = Object.values(manifest.rewrites).flat();
  // 直接检查构建产物，避免环境变量已改为本机、实际转发仍指向远端。
  check(
    rules.every(({ destination }) => destination.startsWith(backend + "/")),
    "构建中存在未指向本地假后端的转发规则",
  );
  for (const source of [
    "/auth/:path*",
    "/api/posts",
    "/oauth/:path*",
    "/analytics/:path*",
  ]) {
    const matches = rules.filter((rule) => rule.source === source);
    check(
      matches.length === 1 && matches[0].destination === backend + source,
      source + " 与本地假后端不匹配",
    );
  }
}

function containsSecret(value) {
  return value.includes(token) || value.includes(privateValue);
}

// 假后端只接受本次生成的一次性令牌。只记录断言所需的布尔值，不记录头部或正文。
function mockBackend() {
  let revoked = false;
  const calls = [];
  const server = createServer(async (req, res) => {
    try {
      // 只处理本次探针和使用本次测试令牌的会话桥请求，排除无关的构建流量。
      const probe = req.headers["x-ih-session-test"] === testId;
      if (!probe && req.headers.satoken !== token) {
        res.writeHead(401).end();
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      const { satoken, ...rest } = req.headers;
      const valid = satoken === token;
      const extra = JSON.stringify([rest, req.url, body]);
      calls.push({
        route: req.method + " " + req.url,
        valid,
        anonymous: satoken === undefined,
        clean:
          !containsSecret(extra) &&
          !extra.includes("ih1.") &&
          !rest["x-satoken"],
      });
      if (!valid || revoked) {
        res.writeHead(401).end();
        return;
      }
      if (req.url === "/auth/logout") {
        revoked = true;
        res.writeHead(204).end();
        return;
      }
      // 会话桥直接访问 /auth/me 时夹带多余字段及 Cookie，验证它们不会回传给浏览器。
      const bridge = req.url === "/auth/me" && !probe;
      const data = bridge ? { ...profile, tokenValue: privateValue } : profile;
      if (bridge)
        res.setHeader("Set-Cookie", "private=" + privateValue + "; Path=/");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data }));
    } catch {
      res.destroy();
    }
  });
  return { server, calls };
}

function localRequest(port, path, headers, data) {
  const body = data === undefined ? undefined : JSON.stringify(data);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host,
        port,
        path,
        method: body ? "POST" : "GET",
        agent: false,
        signal: AbortSignal.timeout(10_000),
        headers: {
          ...(body && {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          }),
          ...headers,
          "x-ih-session-test": testId,
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("error", reject);
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, text }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function sessionCookie(cookies, logout = false) {
  const local = cookies.filter((value) =>
    value.startsWith("ih-local-session="),
  );
  const cookie = local[0] || "";
  check(
    local.length === 1 &&
      /;\s*HttpOnly(?:;|$)/i.test(cookie) &&
      /;\s*SameSite=Lax(?:;|$)/i.test(cookie) &&
      /;\s*Path=\/(?:;|$)/i.test(cookie) &&
      !/;\s*Domain=/i.test(cookie),
    "会话 Cookie 的属性不正确",
  );
  const pair = cookie.split(";")[0];
  check(
    pair === "ih-local-session=" + (logout ? "" : token) &&
      /;\s*Max-Age=0(?:;|$)/i.test(cookie) === logout,
    "会话 Cookie 状态不正确",
  );
  check(
    cookies.every((value) => value === cookie || !containsSecret(value)),
    "多余 Cookie 携带凭据",
  );
  return pair;
}

async function verify(port, backend, calls) {
  const origin = "http://" + host + ":" + port;
  const same = { origin, "sec-fetch-site": "same-origin" };
  const expectRequest = async (
    path,
    expected,
    headers,
    data,
    forwarded,
    anonymous = false,
  ) => {
    const before = calls.length;
    const response = await localRequest(port, path, headers, data);
    const label = path + (data?.action ? " " + data.action : "");
    check(
      response.status === expected,
      label + " 预期 " + expected + "，收到 " + response.status,
    );
    const { "set-cookie": cookies = [], ...other } = response.headers;
    check(
      !containsSecret(response.text + JSON.stringify(other)),
      label + " 响应泄露凭据",
    );
    const writesSession =
      path === sessionPath &&
      expected < 300 &&
      ["exchange", "logout"].includes(data.action);
    if (!writesSession) check(!cookies.length, label + " 不应修改 Cookie");
    if (path === sessionPath) {
      check(
        /\bno-store\b/i.test(other["cache-control"] || ""),
        label + " 缺少禁止缓存指令",
      );
    }
    const count = forwarded ? 1 : 0;
    check(calls.length === before + count, label + " 后端调用次数异常");
    if (forwarded) {
      const call = calls[before];
      check(
        call.route === forwarded && call.clean,
        label + " 转发路径错误或附带多余凭据",
      );
      check(anonymous ? call.anonymous : call.valid, label + " 身份转发不正确");
    }
    return { cookies, text: response.text };
  };

  // 先通过本地构建所用的重写链路探测匿名请求，确认正在运行的实例确实连到本次假后端。
  await expectRequest("/auth/me", 401, same, undefined, "GET /auth/me", true);

  const control = { ...same, "x-ih-session": "1" };
  const exchange = { action: "exchange", token };
  await expectRequest(sessionPath, 403, same, exchange);
  await expectRequest(
    sessionPath,
    403,
    { ...control, origin: backend },
    exchange,
  );

  const session = await expectRequest(
    sessionPath,
    200,
    control,
    exchange,
    "GET /auth/me",
  );
  const cookie = sessionCookie(session.cookies);
  const { marker, user: account } = JSON.parse(session.text);
  check(/^ih1\.[0-9a-f]{64}$/.test(marker), "缺少有效会话标记");
  check(
    account?.id === profile.id &&
      account.username === profile.username &&
      account.enabled === true &&
      account.roles?.[0] === profile.roles[0] &&
      account.permissions?.[0] === profile.permissions[0],
    "交换后的账号信息不正确",
  );

  const authenticated = { ...control, cookie };
  const current = { action: "current", marker };
  const active = await expectRequest(
    sessionPath,
    200,
    authenticated,
    current,
    "GET /auth/me",
  );
  check(active.text === session.text, "当前账号与已交换账号不一致");

  // 额外放入旧版 Cookie，核验代理只使用和标记匹配的 HttpOnly 会话。
  const headers = {
    ...same,
    cookie: cookie + "; satoken=" + privateValue,
    satoken: marker,
  };
  await expectRequest(
    "/auth/me",
    200,
    {
      cookie: headers.cookie,
      satoken: marker,
      "sec-fetch-site": "same-origin",
    },
    undefined,
    "GET /auth/me",
  );
  for (const path of ["/api/posts", "/oauth/sso/code", "/analytics/events"]) {
    await expectRequest(path, 200, headers, { test: true }, "POST " + path);
  }

  const stale = marker.slice(0, -1) + (marker.endsWith("a") ? "b" : "a");
  await expectRequest(
    "/api/posts",
    403,
    { ...headers, "sec-fetch-site": "cross-site" },
    {},
  );
  await expectRequest("/api/posts", 401, { ...same, satoken: marker }, {});
  await expectRequest("/api/posts", 409, { ...headers, satoken: stale }, {});
  await expectRequest(
    "/auth/me",
    401,
    { ...same, cookie: headers.cookie },
    undefined,
    "GET /auth/me",
    true,
  );
  await expectRequest(sessionPath, 409, authenticated, {
    ...current,
    marker: stale,
  });
  await expectRequest(sessionPath, 409, authenticated, {
    action: "logout",
    marker: stale,
  });

  const ended = await expectRequest(
    sessionPath,
    204,
    authenticated,
    { action: "logout", marker },
    "POST /auth/logout",
  );
  sessionCookie(ended.cookies, true);
  await expectRequest(sessionPath, 401, control, current);
  await expectRequest(sessionPath, 401, authenticated, current, "GET /auth/me");
}

let step = "检查本地地址和构建产物";
try {
  check(
    process.argv.length === 3,
    "用法：node scripts/verify-browser-session.mjs http://127.0.0.1:端口",
  );
  const port = portOf(process.argv[2]);
  const backendPort = portOf(process.env.BACKEND_URL);
  check(port !== backendPort, "站点与假后端须使用不同端口");
  const backend = "http://" + host + ":" + backendPort;
  await verifyBuild(backend);
  step = "绑定本地假后端";
  const { server, calls } = mockBackend();
  try {
    server.listen(backendPort, host);
    await once(server, "listening");
    step = "验证本地会话";
    await verify(port, backend, calls);
    console.log(
      "本地会话验证通过，已核验交换、Cookie、同源转发、跨账户拒绝和退出。",
    );
  } finally {
    if (server.listening) {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    }
  }
} catch (error) {
  // 不打印原始请求、响应或异常，避免 CI 日志意外包含凭据。
  console.error(
    step + "失败",
    error instanceof VerificationError ? error.message : "",
  );
  process.exitCode = 1;
}
