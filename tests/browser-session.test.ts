import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteEvent } from "@/app/[locale]/admin/events/lib";
import { completeEmailLogin } from "@/app/[locale]/login/verify/VerifyEmailForm";
import { trackEvent } from "@/lib/analytics";
import {
  endBrowserSession,
  exchangeSession,
  getSessionMarker,
  loadBrowserSession,
  SESSION_MARKER_KEY,
} from "@/lib/browser-session";

const marker = `ih1.${"a".repeat(64)}`;
const other = `ih1.${"b".repeat(64)}`;
const session = { marker, user: { id: 1, username: "alice" } };
const legacy = "test-legacy-session-credential";
const request = vi.fn<typeof fetch>();
const stored = new Map<string, string>();

function memoryStorage(values = new Map<string, string>()) {
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage(stored));
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  request.mockReset();
  stored.clear();
  vi.unstubAllGlobals();
});

function expectPost(body: object) {
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/browser-session", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json", "x-ih-session": "1" },
    body: JSON.stringify(body),
    signal: expect.any(AbortSignal),
  });
}

describe("本地标记和会话恢复", () => {
  it("标记只接受完整的小写版本值，存储不可读时按无标记处理", () => {
    stored.set("satoken", legacy);
    for (const value of [
      legacy,
      marker.slice(1),
      marker.slice(0, -1),
      marker + "a",
      marker.toUpperCase(),
    ]) {
      stored.set(SESSION_MARKER_KEY, value);
      expect(getSessionMarker()).toBeNull();
    }
    stored.set(SESSION_MARKER_KEY, marker);
    expect(getSessionMarker()).toBe(marker);
    vi.stubGlobal("localStorage", undefined);
    expect(getSessionMarker()).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it("无本地记录时允许恢复 HttpOnly Cookie，只保存标记", async () => {
    request.mockResolvedValueOnce(Response.json(session));
    await expect(loadBrowserSession()).resolves.toEqual(session);
    expectPost({ action: "current", marker: null });
    expect([...stored]).toEqual([[SESSION_MARKER_KEY, marker]]);
  });

  it("已有标记时只核对当前 Cookie，不用残留令牌覆盖 Cookie", async () => {
    stored.set(SESSION_MARKER_KEY, marker);
    stored.set("satoken", legacy);
    request.mockResolvedValueOnce(Response.json(session));
    await expect(loadBrowserSession()).resolves.toEqual(session);
    expectPost({ action: "current", marker });
    expect([...stored]).toEqual([[SESSION_MARKER_KEY, marker]]);
  });

  it("旧令牌只在迁移时作为同源请求正文发送，成功后删除", async () => {
    stored.set("satoken", legacy);
    request.mockResolvedValueOnce(Response.json(session));
    await expect(loadBrowserSession()).resolves.toEqual(session);
    expectPost({ action: "exchange", token: legacy });
    expect([...stored]).toEqual([[SESSION_MARKER_KEY, marker]]);
  });

  it.each([401, 409])(
    "会话过期或不匹配时清理原标记和旧令牌（%i）",
    async (status) => {
      for (const key of [SESSION_MARKER_KEY, "satoken"]) {
        stored.set(key, key === "satoken" ? legacy : marker);
        request.mockResolvedValueOnce(new Response(null, { status }));
        await expect(loadBrowserSession()).resolves.toBeNull();
        expect(stored.size).toBe(0);
      }
    },
  );

  it("交换新凭据失败不注销其他有效账号", async () => {
    stored.set(SESSION_MARKER_KEY, other);
    request.mockResolvedValueOnce(new Response(legacy, { status: 401 }));
    await expect(exchangeSession(legacy)).rejects.toThrow(
      "登录已失效或会话已变更",
    );
    expect(getSessionMarker()).toBe(other);
  });

  it("服务异常不清理存储，不将服务端错误或网络细节泄露给调用方", async () => {
    stored.set("satoken", legacy);
    request
      .mockResolvedValueOnce(new Response(legacy, { status: 503 }))
      .mockRejectedValueOnce(new Error(legacy));
    await expect(loadBrowserSession()).rejects.toThrow(/^会话服务暂不可用$/);
    await expect(loadBrowserSession()).rejects.toThrow(/^会话服务暂不可用$/);
    expect(stored.get("satoken")).toBe(legacy);
  });

  it("不信任异常成功响应、失效用户或与请求不符的标记", async () => {
    stored.set(SESSION_MARKER_KEY, marker);
    for (const response of [
      new Response(legacy),
      Response.json({ marker }),
      Response.json({ ...session, marker: legacy }),
      Response.json({ ...session, marker: other }),
      Response.json({ marker, user: { ...session.user, enabled: false } }),
    ]) {
      request.mockResolvedValueOnce(response);
      await expect(loadBrowserSession()).rejects.toThrow(/^会话服务响应无效$/);
      expect(getSessionMarker()).toBe(marker);
    }
  });
});

describe("退出与跨标签切换", () => {
  it.each([200, 401, 409])(
    "旧标记的迟到响应不会改写新账号（%i）",
    async (status) => {
      stored.set(SESSION_MARKER_KEY, marker);
      request.mockResolvedValueOnce(Response.json(session, { status }));
      const pending = loadBrowserSession();
      stored.set(SESSION_MARKER_KEY, other);
      await expect(pending).resolves.toBeNull();
      expect(getSessionMarker()).toBe(other);
    },
  );

  it("迁移中旧令牌被替换时不保存过时会话", async () => {
    stored.set("satoken", legacy);
    request.mockResolvedValueOnce(Response.json(session));
    const pending = loadBrowserSession();
    stored.set("satoken", "newer");
    await expect(pending).resolves.toBeNull();
    expect([...stored]).toEqual([["satoken", "newer"]]);
  });

  it("登录交换排在核验之前时，核验采用锁内刚完成的登录", async () => {
    // 用微任务按申请顺序授锁，模拟本页等待登录期间另一标签写入标记并触发核验。
    let queue: Promise<unknown> = Promise.resolve();
    const lock = vi.fn(
      (_name: string, _options: LockOptions, run: () => Promise<unknown>) => {
        queue = queue.then(run);
        return queue;
      },
    );
    vi.stubGlobal("window", { navigator: { locks: { request: lock } } });
    request
      .mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json(session));
    const login = exchangeSession(legacy);
    stored.set(SESSION_MARKER_KEY, other);
    const refresh = loadBrowserSession();
    expect(request).not.toHaveBeenCalled();
    await expect(login).resolves.toEqual(session);
    await expect(refresh).resolves.toEqual(session);
    expect(lock.mock.calls.map(([, options]) => options.mode)).toEqual([
      "exclusive",
      "shared",
    ]);
    expect(
      request.mock.calls.map(([, init]) => JSON.parse(String(init?.body))),
    ).toEqual([
      { action: "exchange", token: legacy },
      { action: "current", marker },
    ]);
    expect(getSessionMarker()).toBe(marker);
  });

  it("等跨标签写锁期间已换号，只核验新标记，不迁移或退出旧账号", async () => {
    stored.set("satoken", legacy);
    const lock = vi.fn(
      async (
        _name: string,
        { mode }: LockOptions,
        run: () => Promise<unknown>,
      ) => {
        expect(mode).toBe("exclusive");
        stored.delete("satoken");
        stored.set(SESSION_MARKER_KEY, other);
        return run();
      },
    );
    vi.stubGlobal("window", { navigator: { locks: { request: lock } } });
    const latest = { marker: other, user: { id: 2, username: "bob" } };
    request.mockResolvedValueOnce(Response.json(latest));
    await expect(loadBrowserSession()).resolves.toEqual(latest);
    stored.set(SESSION_MARKER_KEY, marker);
    await endBrowserSession(marker);
    expect(lock).toHaveBeenCalledTimes(2);
    expectPost({ action: "current", marker: other });
    expect(getSessionMarker()).toBe(other);
  });

  it("等锁期间已退出，不以空标记恢复旧会话", async () => {
    stored.set(SESSION_MARKER_KEY, marker);
    const lock = (
      _name: string,
      _options: LockOptions,
      run: () => Promise<unknown>,
    ) => {
      stored.delete(SESSION_MARKER_KEY);
      return run();
    };
    vi.stubGlobal("window", { navigator: { locks: { request: lock } } });
    await expect(loadBrowserSession()).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(getSessionMarker()).toBeNull();
  });

  it("确认退出后删除当前标记，旧标签不能注销新用户", async () => {
    stored.set(SESSION_MARKER_KEY, marker);
    await endBrowserSession(other);
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await endBrowserSession(marker);
    expectPost({ action: "logout", marker });
    expect(stored.size).toBe(0);
  });

  it("等待退出确认期间换号，不能清除新标记", async () => {
    stored.set(SESSION_MARKER_KEY, marker);
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const pending = endBrowserSession(marker);
    stored.set(SESSION_MARKER_KEY, other);
    await pending;
    expect(getSessionMarker()).toBe(other);
  });

  it.each([200, 503])(
    "退出结果未确认时保留标记，允许重试（%i）",
    async (status) => {
      stored.set(SESSION_MARKER_KEY, marker);
      request.mockResolvedValueOnce(new Response(null, { status }));
      await expect(endBrowserSession(marker)).rejects.toThrow();
      expect(getSessionMarker()).toBe(marker);
    },
  );
});

describe("登录与业务请求", () => {
  it("邮箱验证在同标签消费一次性随机数，跳转地址里没有登录凭据", async () => {
    const replace = vi.fn();
    const temporary = new Map<string, string>();
    vi.stubGlobal("window", { location: { replace } });
    vi.stubGlobal("sessionStorage", memoryStorage(temporary));
    request.mockResolvedValueOnce(Response.json(session));
    await completeEmailLogin("en", async () => {
      expect(temporary.size).toBe(1);
      return { data: { tokenValue: legacy } };
    });
    expect(temporary.size).toBe(0);
    expectPost({ action: "exchange", token: legacy });
    expect(replace).toHaveBeenCalledExactlyOnceWith("/en");
    expect([...stored]).toEqual([[SESSION_MARKER_KEY, marker]]);
  });

  it("邮箱验证期间随机数失效则拒绝交换", async () => {
    const temporary = new Map<string, string>();
    vi.stubGlobal("sessionStorage", memoryStorage(temporary));
    await expect(
      completeEmailLogin("zh", async () => {
        temporary.clear();
        return { data: { tokenValue: legacy } };
      }),
    ).rejects.toThrow("验证已过期");
    expect(request).not.toHaveBeenCalled();
  });

  it("埋点和管理操作仅使用标记，迁移前不转发令牌", async () => {
    request.mockImplementation(async () => new Response());
    stored.set("satoken", legacy);
    await trackEvent("anonymous");
    stored.set(SESSION_MARKER_KEY, marker);
    await trackEvent("signed-in");
    await deleteEvent(3);
    expect(request.mock.calls[0][1]?.headers).not.toHaveProperty("satoken");
    expect(request.mock.calls[1][1]?.headers).toMatchObject({
      satoken: marker,
    });
    expect(request.mock.calls[2][1]?.headers).toMatchObject({
      satoken: marker,
    });
    expect(JSON.stringify(request.mock.calls)).not.toContain(legacy);
  });
});
