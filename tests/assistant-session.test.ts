import { afterEach, describe, expect, it, vi } from "vitest";
import { updateAssistantSettings } from "@/app/hooks/useAssistantSettings";
import {
  clearLegacyAssistantSettings,
  fetchAssistant,
} from "@/lib/assistant-session";
import { SESSION_MARKER_KEY } from "@/lib/browser-session";

afterEach(() => vi.unstubAllGlobals());

describe("助手隐私", () => {
  it("密钥只属于当前服务商，切换或手动清空时不再沿用旧值", () => {
    const current = {
      provider: "openai" as const,
      apiKey: "fake-key",
      revision: 0,
    };
    const switched = updateAssistantSettings(current, { provider: "gemini" });
    expect(switched).toEqual({ provider: "gemini", apiKey: "", revision: 1 });
    const changed = updateAssistantSettings(switched, {
      apiKey: "other-fake-key",
    });
    expect(changed.revision).toBe(2);
    expect(updateAssistantSettings(changed, { apiKey: "" }).apiKey).toBe("");
    expect(
      updateAssistantSettings(changed, { provider: "openai" }).apiKey,
    ).toBe("");
    const free = updateAssistantSettings(changed, { provider: "intern" });
    expect(updateAssistantSettings(free, { apiKey: "late-input" }).apiKey).toBe(
      "",
    );
  });

  it("浏览器禁用存储时清理降级，匿名请求不允许携带已有 Cookie 或会话头", async () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("denied");
      },
    });
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", request);
    expect(() => clearLegacyAssistantSettings()).not.toThrow();
    await fetchAssistant("/api/chat", null, {
      credentials: "include",
      headers: { "x-satoken": "stale", satoken: "old" },
    });
    const init = request.mock.calls[0][1];
    expect(init).toMatchObject({
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    });
    expect(new Headers(init?.headers).has("x-satoken")).toBe(false);
    expect(new Headers(init?.headers).has("satoken")).toBe(false);
  });

  it.each([
    ["/analytics/events", "satoken"],
    ["/api/chat", "x-satoken"],
    ["/api/suggestions", "x-satoken"],
  ] as const)("%s 仅发送该接口需要的会话标记", async (endpoint, field) => {
    const marker = "ih1." + "a".repeat(64);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === SESSION_MARKER_KEY ? marker : null),
    });
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", request);
    await fetchAssistant(endpoint, marker, {
      method: "POST",
      headers: { satoken: "old", "x-satoken": "old" },
    });
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(endpoint);
    expect(init?.credentials).toBe("same-origin");
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      [field]: marker,
    });
  });

  it("跨标签换号或退出后即使尚未收到存储事件也阻止旧页提交", async () => {
    const current = "ih1." + "a".repeat(64);
    const other = "ih1." + "b".repeat(64);
    let stored: string | null = current;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === SESSION_MARKER_KEY ? stored : null),
    });
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", request);
    await fetchAssistant("/api/chat", current);
    const init = request.mock.calls[0][1];
    expect(init?.credentials).toBe("same-origin");
    expect(new Headers(init?.headers).get("x-satoken")).toBe(current);
    stored = other;
    await expect(fetchAssistant("/api/chat", current)).rejects.toThrow();
    await expect(fetchAssistant("/api/suggestions", null)).rejects.toThrow();
    stored = null;
    await expect(
      fetchAssistant("/analytics/events", current),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });
});
