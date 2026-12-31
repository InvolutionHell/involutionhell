import { afterEach, describe, expect, it, vi } from "vitest";
import { armLoginNonce, observeBrowserSession } from "@/lib/use-auth";
import { SESSION_MARKER_KEY } from "@/lib/browser-session";
import { LEGACY_ASSISTANT_KEY } from "@/lib/assistant-session";

const first = {
  marker: "ih1." + "a".repeat(64),
  user: { id: 1, username: "first" },
};
const second = {
  marker: "ih1." + "b".repeat(64),
  user: { id: 2, username: "second" },
};

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
    removeItem: vi.fn((key: string) => void values.delete(key)),
  };
}

function browser() {
  const storage = memoryStorage();
  const request = vi.fn<typeof fetch>();
  const win = Object.assign(new EventTarget(), {
    localStorage: storage,
    sessionStorage: memoryStorage(),
    location: { hash: "", pathname: "/zh", search: "", replace: vi.fn() },
    history: { replaceState: vi.fn(), state: null },
    alert: vi.fn(),
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("fetch", request);

  const publish = vi.fn<Parameters<typeof observeBrowserSession>[1]>();
  function start() {
    const observer = observeBrowserSession("zh", publish);
    stopped.push(observer.stop);
    return observer;
  }
  function change(marker: string | null) {
    if (marker) storage.setItem(SESSION_MARKER_KEY, marker);
    else storage.removeItem(SESSION_MARKER_KEY);
    win.dispatchEvent(
      Object.assign(new Event("storage"), { key: SESSION_MARKER_KEY }),
    );
  }
  return { storage, request, win, start, publish, change };
}

const stopped: Array<() => void> = [];
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
  for (const stop of stopped.splice(0)) stop();
  vi.unstubAllGlobals();
});

describe("登录会话", () => {
  it("短暂故障只重试当前会话一次，等待时不误报退出", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { storage, request, start, publish } = browser();
    storage.setItem(SESSION_MARKER_KEY, first.marker);
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    request.mockResolvedValueOnce(Response.json(first));
    start();
    await vi.advanceTimersByTimeAsync(500);
    expect(publish).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(publish).toHaveBeenLastCalledWith(first);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("严格模式重挂载只交换一次回调令牌，保留非凭据片段，清除旧助手设置", async () => {
    const { storage, request, win, start, publish } = browser();
    const nonce = armLoginNonce(win.sessionStorage as unknown as Storage);
    win.location.hash = `#token=fake-token&n=${nonce}&section=docs`;
    storage.setItem(LEGACY_ASSISTANT_KEY, "malformed-fake-key");
    storage.setItem("draft", "keep");
    request.mockResolvedValueOnce(Response.json(first));
    start().stop();
    start();
    await tick();
    expect(win.history.replaceState).toHaveBeenCalledWith(
      null,
      "",
      "/zh#section=docs",
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
      action: "exchange",
      token: "fake-token",
    });
    expect(publish).toHaveBeenCalledWith(first);
    expect(storage.setItem).not.toHaveBeenCalledWith(
      "satoken",
      expect.anything(),
    );
    expect(storage.getItem).not.toHaveBeenCalledWith(LEGACY_ASSISTANT_KEY);
    expect(storage.getItem(LEGACY_ASSISTANT_KEY)).toBeNull();
    expect(storage.getItem("draft")).toBe("keep");
  });

  it("非法回调仍清除地址栏凭据，不发出交换请求", async () => {
    const { win, start, request } = browser();
    win.location.hash = "#token=fake&n=unverified";
    start();
    await tick();
    expect(win.history.replaceState).toHaveBeenCalledWith(null, "", "/zh");
    expect(win.location.replace).toHaveBeenCalledWith(
      "/zh/login?error=oauth_state",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("跨标签换号立即卸载旧身份，迟到的旧响应不能覆盖新账号或清除其标记", async () => {
    const { storage, request, publish, start, change } = browser();
    storage.setItem(SESSION_MARKER_KEY, first.marker);
    let finish!: (response: Response) => void;
    request.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    request.mockResolvedValueOnce(Response.json(second));
    start();
    await tick();
    change(second.marker);
    expect(publish).toHaveBeenLastCalledWith(undefined);
    await tick();
    expect(publish).toHaveBeenLastCalledWith(second);
    finish(new Response(null, { status: 401 }));
    await tick();
    expect(publish).toHaveBeenCalledTimes(2);
    expect(storage.getItem(SESSION_MARKER_KEY)).toBe(second.marker);
  });

  it("从页面缓存恢复时重新验证，过期会话及旧密钥一并清除", async () => {
    const { storage, request, publish, win, start } = browser();
    storage.setItem(SESSION_MARKER_KEY, first.marker);
    request.mockResolvedValueOnce(Response.json(first));
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    start();
    await tick();
    expect(publish).toHaveBeenLastCalledWith(first);
    storage.setItem(LEGACY_ASSISTANT_KEY, "fake-key");
    win.dispatchEvent(
      Object.assign(new Event("pageshow"), { persisted: true }),
    );
    expect(publish).toHaveBeenLastCalledWith(undefined);
    await tick();
    expect(publish).toHaveBeenLastCalledWith(null);
    expect(storage.getItem(SESSION_MARKER_KEY)).toBeNull();
    expect(storage.getItem(LEGACY_ASSISTANT_KEY)).toBeNull();
  });

  it("退出失败保留已验证会话，切换后旧页面不能注销新账号", async () => {
    const { storage, request, publish, win, start } = browser();
    request.mockResolvedValueOnce(Response.json(first));
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const observer = start();
    await tick();
    const current = publish.mock.calls[0][0];
    if (!current) throw new Error("没有登录结果");
    await observer.logout(current);
    expect(win.alert).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenLastCalledWith(first);
    expect(storage.getItem(SESSION_MARKER_KEY)).toBe(first.marker);
    storage.setItem(SESSION_MARKER_KEY, second.marker);
    await observer.logout(current);
    expect(request).toHaveBeenCalledTimes(2);
    expect(storage.getItem(SESSION_MARKER_KEY)).toBe(second.marker);
  });

  it("本页退出直接通知组件，其他标签清空登录后会重新验证", async () => {
    const { storage, request, publish, start, change } = browser();
    request.mockResolvedValueOnce(Response.json(first));
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const observer = start();
    await tick();
    const current = publish.mock.calls[0][0];
    if (!current) throw new Error("没有登录结果");
    await observer.logout(current);
    expect(publish).toHaveBeenLastCalledWith(null);
    expect(storage.getItem(SESSION_MARKER_KEY)).toBeNull();
    change(null);
    expect(publish).toHaveBeenLastCalledWith(undefined);
    await tick();
    expect(publish).toHaveBeenLastCalledWith(null);
  });
});
