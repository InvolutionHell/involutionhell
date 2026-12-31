import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/browser-session/route";
import { cookieToken, sessionMarker } from "@/lib/browser-session-server";
import { proxy } from "@/proxy";

const token = "7ba69032-1234-4321-9728-000000000001";
const marker = sessionMarker(token);
const origin = "https://involutionhell.com";
const cookie = "__Host-ih-session=" + token;
const user = { id: 37, username: "tester", enabled: true, roles: ["user"] };

function req(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(origin + "/api/browser-session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-ih-session": "1",
      origin,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function identity(data: object) {
  vi.stubEnv("BACKEND_URL", "http://127.0.0.1:8181");
  const fn = vi.fn(async () => Response.json({ data }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("浏览器会话桥", () => {
  it("后端成功包残缺时不误删待迁移会话", async () => {
    identity({ id: 42 });
    const res = await POST(req({ action: "exchange", token }));
    expect(res.status).toBe(503);
    expect(res.headers.has("set-cookie")).toBe(false);
  });
  it("后端验证通过才签发只供本站读取的 Cookie，显式选择响应字段", async () => {
    const fetcher = identity({ ...user, token });
    const res = await POST(req({ action: "exchange", token }));
    expect(res.status).toBe(200);
    expect(fetcher).toHaveBeenCalledWith(
      new URL("http://127.0.0.1:8181/auth/me"),
      expect.objectContaining({
        headers: { satoken: token },
        redirect: "error",
        cache: "no-store",
      }),
    );
    expect(res.cookies.get("__Host-ih-session")).toMatchObject({
      value: token,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
    expect(res.cookies.get("__Host-ih-session")?.domain).toBeUndefined();
    expect(res.cookies.get("satoken")).toMatchObject({ value: "", maxAge: 0 });
    expect(res.headers.get("cache-control")).toContain("no-store");
    const data = await res.json();
    expect(data.marker).toBe(marker);
    expect(data.user).toMatchObject(user);
    expect(JSON.stringify(data)).not.toContain(token);
  });
  it("只为经后端确认的管理员保留跨子域管理入口", async () => {
    identity({ ...user, roles: ["admin"] });
    const res = await POST(req({ action: "exchange", token }));
    expect(res.cookies.get("satoken")).toMatchObject({
      domain: "involutionhell.com",
      httpOnly: true,
      secure: true,
      value: token,
    });
  });
  it.each([
    { origin: "https://outside.invalid" },
    { origin: "null" },
    { "sec-fetch-site": "same-site" },
    { "x-ih-session": "0" },
  ] as Record<string, string>[])(
    "拒绝不同来源或缺少会话请求标识的交换 %j",
    async (headers) => {
      const fetcher = identity(user);
      const res = await POST(req({ action: "exchange", token }, headers));
      expect(res.status).toBe(403);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it("仅有版本指纹、旧登录或无效标记不能恢复凭据", async () => {
    const fetcher = identity(user);
    expect(cookieToken(req({}, { cookie: "satoken=" + token }))).toBeNull();
    expect(
      (await POST(req({ action: "exchange", token: marker }))).status,
    ).toBe(401);
    expect((await POST(req({ action: "current", marker }))).status).toBe(401);
    expect(
      (await POST(req({ action: "logout", marker: marker + "a" }, { cookie })))
        .status,
    ).toBe(409);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("恢复不重发 Cookie，退出只清除已核实的会话", async () => {
    const fetcher = identity(user);
    const loaded = await POST(
      req({ action: "current", marker: null }, { cookie }),
    );
    expect(loaded.headers.has("set-cookie")).toBe(false);
    expect((await loaded.json()).marker).toBe(marker);
    const out = await POST(req({ action: "logout", marker }, { cookie }));
    expect(out.status).toBe(204);
    expect(out.cookies.get("__Host-ih-session")?.maxAge).toBe(0);
    expect(out.cookies.get("satoken")?.maxAge).toBe(0);
    expect(fetcher).toHaveBeenLastCalledWith(
      new URL("http://127.0.0.1:8181/auth/logout"),
      expect.objectContaining({ method: "POST" }),
    );
  });
  it("失效会话与短暂故障分开处理，异常响应不泄露内容", async () => {
    identity(user);
    for (const [status, expected] of [
      [401, 401],
      [500, 503],
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(token, { status })),
      );
      const res = await POST(req({ action: "exchange", token }));
      expect(res.status).toBe(expected);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(await res.text()).toBe("");
    }
  });
  it.each([
    "/api/chat",
    "/api/upload",
    "/api/posts",
    "/oauth/bind/github",
    "/oauth/sso/code",
    "/analytics/events",
    "/auth/me",
  ])("%s 只向上游转发对应会话，保留其他 Cookie", (path) => {
    const field = ["/api/chat", "/api/upload"].includes(path)
      ? "x-satoken"
      : "satoken";
    const res = proxy(
      new NextRequest(origin + path, {
        headers: {
          [field]: marker,
          origin,
          cookie: cookie + "; satoken=old; lang=zh",
        },
      }),
    );
    expect(res.headers.get("x-middleware-request-" + field)).toBe(token);
    expect(res.headers.get("x-middleware-request-cookie")).toBe("lang=zh");
    expect(res.headers.has(field)).toBe(false);
    expect(res.headers.has("location")).toBe(false);
  });
  it("拒绝旧标签页错用新登录，匿名和建议生成请求不附带凭据", () => {
    const check = (headers: Record<string, string>, path = "/api/chat") =>
      proxy(new NextRequest(origin + path, { headers }));
    expect(
      check({ cookie, origin, "x-satoken": sessionMarker("other") }).status,
    ).toBe(409);
    expect(check({ origin, "x-satoken": marker }).status).toBe(401);
    expect(
      check({ cookie, origin: "https://outside.invalid", "x-satoken": marker })
        .status,
    ).toBe(403);
    expect(
      check({ cookie, origin }).headers.has("x-middleware-request-cookie"),
    ).toBe(false);
    expect(
      check(
        { cookie, origin, "x-satoken": marker },
        "/api/suggestions",
      ).headers.has("x-middleware-request-x-satoken"),
    ).toBe(false);
  });
});
