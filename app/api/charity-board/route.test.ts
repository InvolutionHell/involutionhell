import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as exchange } from "@/app/api/browser-session/route";
import { bindAccountForm } from "@/lib/account-form";
import { sessionMarker } from "@/lib/browser-session-server";
import { proxy } from "@/proxy";
import { GET, POST } from "./route";
const { hash } = vi.hoisted(() => ({
  hash: new Map<string, Record<string, unknown>>(),
}));
vi.mock("@upstash/redis", () => ({
  Redis: class {
    async hgetall(key: string) {
      return hash.get(key) ?? {};
    }
    async hset(key: string, value: Record<string, unknown>) {
      hash.set(key, { ...hash.get(key), ...value });
      return 1;
    }
  },
}));
const stamp = "2026-12-29T13:00:00.000Z";
const contact = {
  id: "cafebabe-1234-4123-8123-123456789012",
  name: "Fixture contact",
  organization: "Fixture institution",
  group: "institution",
  status: "sent",
  updatedAt: stamp,
  note: "",
};
const seed = {
  asOf: stamp,
  contacts: [contact],
  milestones: ["research", "software", "prototype", "testing", "delivery"].map(
    (id) => ({ id, status: "planned", updatedAt: stamp }),
  ),
};
const path = "/api/charity-board";
const host = "board.example.test";
const origin = "https://" + host;
const internal = "http://127.0.0.1:3000";
const owner = "fixture-owner-session-01";
const member = "fixture-member-session-02";
const outsider = "fixture-outsider-session-03";
const disabled = "fixture-disabled-session-04";
const milestone = { milestone: { id: "research", status: "done" } };

const authenticate = vi.fn(async (token: string | null) => {
  const githubId = token === member ? "200" : token === outsider ? 300 : 100;
  if (![owner, member, outsider, disabled].includes(token ?? ""))
    return new Response(null, { status: 401 });
  return Response.json({
    data: {
      id: 42,
      username: "fixture",
      githubId,
      enabled: token !== disabled,
    },
  });
});

// 模拟 TLS 在反向代理终止。业务路由只能收到 Next 代理改写后的请求头。
function dispatch(
  cookie: string | null,
  init: RequestInit,
  source: string | null = origin,
) {
  const { method = "GET", body } = init;
  const headers = new Headers(init.headers);
  headers.set("host", host);
  headers.set("sec-fetch-site", "same-origin");
  if (method === "POST" && source) headers.set("origin", source);
  if (cookie) headers.set("cookie", "__Host-ih-session=" + cookie);
  const result = proxy(
    new NextRequest(internal + path, { method, headers, body }),
  );
  if (!result.ok) return result;
  const forwarded = new Headers();
  for (const key of (
    result.headers.get("x-middleware-override-headers") ?? ""
  ).split(",")) {
    const value = result.headers.get("x-middleware-request-" + key);
    if (value !== null) forwarded.set(key, value);
  }
  expect(forwarded.has("cookie")).toBe(false);
  const req = new NextRequest(internal + path, {
    method,
    headers: forwarded,
    body,
  });
  return method === "POST" ? POST(req) : GET(req);
}

function request(token: string | null, body?: unknown, source?: string | null) {
  return dispatch(
    token,
    {
      method: body ? "POST" : "GET",
      headers: {
        ...(token ? { "x-satoken": sessionMarker(token) } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    source,
  );
}

beforeEach(() => {
  hash.clear();
  authenticate.mockClear();
  vi.stubEnv("CHARITY_OWNER_GITHUB_ID", "100");
  vi.stubEnv("CHARITY_MEMBER_GITHUB_IDS", "200");
  vi.stubEnv("BACKEND_URL", "https://backend.example.test/");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.example.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "fixture");
  for (const key of [
    "UPSTASH_REDIS_REST_KV_REST_API_URL",
    "UPSTASH_REDIS_REST_KV_REST_API_TOKEN",
    "KV_REST_API_URL",
    "KV_REST_API_TOKEN",
  ])
    vi.stubEnv(key, undefined);
  vi.stubEnv("CHARITY_BOARD_SEED", JSON.stringify(seed));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: URL | string, init: RequestInit) => {
      if (String(url) !== "https://backend.example.test/auth/me")
        throw new Error("测试只允许模拟登录服务");
      return authenticate(new Headers(init.headers).get("satoken"));
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("项目成员看板", () => {
  it("负责人用表单标记和 HttpOnly 会话读写，前端无需读取令牌", async () => {
    const login = await exchange(
      new NextRequest(internal + "/api/browser-session", {
        method: "POST",
        headers: {
          host,
          origin,
          "content-type": "application/json",
          "x-ih-session": "1",
        },
        body: JSON.stringify({ action: "exchange", token: owner }),
      }),
    );
    const cookie = login.cookies.get("__Host-ih-session");
    expect(cookie).toMatchObject({ httpOnly: true, secure: true });
    const { marker, user } = await login.json();
    expect(marker).toBe(sessionMarker(owner));
    const form = bindAccountForm(
      user.id,
      marker,
      (id, value) => id === user.id && value === marker,
    );
    const backend = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
      if (url !== path) return backend(url, init);
      expect(new Headers(init.headers).get("x-satoken")).toBe(marker);
      expect(init.redirect).toBe("error");
      return dispatch(cookie?.value ?? null, init);
    });
    for (const change of [{ ...contact, status: "replied" }, milestone]) {
      const result = await form.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });
      expect(result?.status).toBe(200);
    }
    const current = await form.request(path);
    expect(current?.body).toMatchObject({
      canEdit: true,
      snapshot: {
        contacts: [
          { ...contact, status: "replied", updatedAt: expect.any(String) },
        ],
      },
    });
    expect(current?.body.snapshot.milestones[0].status).toBe("done");
    expect(JSON.stringify(current?.body)).not.toContain(owner);
    expect(authenticate).toHaveBeenCalledTimes(4);
    expect(authenticate).toHaveBeenLastCalledWith(owner);
  });

  it.each([
    [null, 401],
    [outsider, 403],
    [disabled, 403],
  ] as const)(
    "未登录、非成员和停用账号均不能访问 %s",
    async (token, status) => {
      for (const body of [undefined, contact]) {
        const result = await request(token, body);
        expect(result.status).toBe(status);
        expect(await result.text()).not.toContain(contact.name);
        expect(result.headers.get("cache-control")).toContain("no-store");
      }
      expect(hash.size).toBe(0);
    },
  );

  it("成员只能读取，不能改联系人或里程碑", async () => {
    const result = await request(member);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(await result.json()).toMatchObject({
      canEdit: false,
      snapshot: seed,
    });
    expect((await request(member, contact)).status).toBe(403);
    expect((await request(member, milestone)).status).toBe(403);
    expect(hash.size).toBe(0);
  });

  it("仅有标记、仅有 Cookie 或跨标签换号后，均不能用旧表单写入", async () => {
    const init = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-satoken": sessionMarker(owner),
      },
      body: JSON.stringify(milestone),
    };
    expect((await dispatch(null, init)).status).toBe(401);
    expect((await dispatch(owner, { ...init, headers: {} })).status).toBe(401);
    expect((await dispatch(member, init)).status).toBe(409);
    expect(authenticate).not.toHaveBeenCalled();
    expect(hash.size).toBe(0);
  });

  it.each([null, "https://other.example.test", internal])(
    "写入时拒绝非站点来源 %s",
    async (source) => {
      expect((await request(owner, milestone, source)).status).toBe(403);
      expect(authenticate).not.toHaveBeenCalled();
      expect(hash.size).toBe(0);
    },
  );

  it("登录服务返回拒绝状态时，即使携带身份信息也不可写", async () => {
    authenticate.mockResolvedValueOnce(
      Response.json({ code: 401, data: { githubId: 100, enabled: true } }),
    );
    expect((await request(owner, milestone)).status).toBe(401);
    expect(hash.size).toBe(0);
  });

  it.each([
    ["application/json; charset=utf-8", "{", 400],
    ["text/plain", JSON.stringify(milestone), 415],
  ] as const)("无效请求 %s 不写入看板", async (contentType, body, status) => {
    const result = await dispatch(owner, {
      method: "POST",
      headers: {
        "content-type": contentType,
        "x-satoken": sessionMarker(owner),
      },
      body,
    });
    expect(result.status).toBe(status);
    expect(hash.size).toBe(0);
  });

  it("初始快照不完整时不能先行写入里程碑", async () => {
    vi.stubEnv(
      "CHARITY_BOARD_SEED",
      JSON.stringify({ ...seed, milestones: [] }),
    );
    expect((await request(owner, milestone)).status).toBe(503);
    expect(hash.size).toBe(0);
  });

  it.each([
    "CHARITY_OWNER_GITHUB_ID",
    "BACKEND_URL",
    "CHARITY_BOARD_SEED",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
  ])("缺少 %s 时不提供看板，也不写入任何更改", async (key) => {
    vi.stubEnv(key, undefined);
    for (const body of [undefined, milestone, contact]) {
      const result = await request(owner, body);
      expect(result.status).toBe(503);
      expect(await result.text()).not.toContain(contact.name);
    }
    expect(hash.size).toBe(0);
  });
});
