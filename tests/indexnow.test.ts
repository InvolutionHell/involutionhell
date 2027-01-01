import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const page = "https://docs.example/zh/docs/guide";
const host = "docs.example";
const send = vi.fn<typeof fetch>();

async function submit(method: "GET" | "POST") {
  const route = await import("@/app/api/indexnow/route");
  const headers = { host, authorization: "Bearer local-test" };
  const url = "https://docs.example/api/indexnow";
  if (method === "GET") {
    return route.GET(
      new Request(url + "?url=" + encodeURIComponent(page), { headers }),
    );
  }
  return route.POST(
    new Request(url, {
      method,
      headers,
      body: JSON.stringify({ urlList: [page, page] }),
    }),
  );
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("INDEXNOW_API_TOKEN", "local-test");
  vi.stubEnv("INDEXNOW_KEY", "local-key");
  vi.stubGlobal("fetch", send.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(["GET", "POST"] as const)("IndexNow %s", (method) => {
  it.each([200, 202])("保留上游回执 %i 和去重后的提交清单", async (status) => {
    send.mockResolvedValue(new Response("", { status }));
    const res = await submit(method);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({
      ok: true,
      indexnow: { ok: true, status, body: "" },
      submitted: [page],
      ...(method === "POST" ? { host } : {}),
    });
    expect(send).toHaveBeenCalledTimes(1);
    const [endpoint, init] = send.mock.calls[0];
    expect(endpoint).toBe("https://api.indexnow.org/indexnow");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      host,
      key: "local-key",
      keyLocation: "https://docs.example/local-key.txt",
      urlList: [page],
    });
  });

  // 发布工作流按 HTTP 状态码判断结果。拒收时不能回报已提交，也不转发上游错误正文。
  it.each([400, 403, 422, 429, 503])(
    "上游拒收 %i 时通知调用方",
    async (status) => {
      send.mockResolvedValue(new Response("upstream-private", { status }));
      const res = await submit(method);
      expect(res.status).toBe(status);
      expect(res.ok).toBe(false);
      const body = await res.json();
      expect(body).toMatchObject({
        ok: false,
        indexnow: { ok: false, status },
      });
      expect(body).not.toHaveProperty("submitted");
      expect(JSON.stringify(body)).not.toContain("upstream-private");
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it("不跟随上游重定向或将其报告为提交成功", async () => {
    send.mockResolvedValue(Response.redirect("https://other.example/", 307));
    const res = await submit(method);
    expect(send.mock.calls[0][1]?.redirect).toBe("manual");
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false });
  });

  it("连接失败时返回固定错误，不回显异常内容", async () => {
    send.mockRejectedValue(new TypeError("upstream-private"));
    const res = await submit(method);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(JSON.stringify(body)).not.toContain("upstream-private");
  });

  it("认证失败时不请求上游", async () => {
    vi.stubEnv("INDEXNOW_API_TOKEN", "different-local-token");
    expect((await submit(method)).status).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("IndexNow 批量请求", () => {
  function post(payload: unknown) {
    return new Request("https://docs.example/api/indexnow", {
      method: "POST",
      headers: { host, authorization: "Bearer local-test" },
      body: JSON.stringify(payload),
    });
  }

  it.each([
    null,
    { host: 7, url: page },
    { urls: 7 },
    { urlList: [page, 7] },
    { urlList: [page, "invalid"] },
    { urls: ["ftp://docs.example/download"], url: page },
    { urls: [page], url: "" },
  ])("格式错误时返回 400，不向上游提交部分清单 %#", async (payload) => {
    const { POST } = await import("@/app/api/indexnow/route");
    send.mockResolvedValue(new Response("", { status: 200 }));
    const res = await POST(post(payload));
    expect(res.status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("保留指定引擎和合并去重后的 URL 顺序", async () => {
    const { POST } = await import("@/app/api/indexnow/route");
    send.mockResolvedValue(new Response("", { status: 200 }));
    const other = "https://docs.example/en/docs/guide";
    const res = await POST(
      post({ url: page, urls: [other], urlList: [page], engine: "bing" }),
    );
    expect(send.mock.calls[0][0]).toBe("https://www.bing.com/indexnow");
    expect(await res.json()).toMatchObject({ submitted: [page, other] });
  });
});
