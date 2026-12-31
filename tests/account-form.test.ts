import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { settingsPreferences } from "@/app/[locale]/settings/SettingsForm";
import { bindAccountForm } from "@/lib/account-form";
import { submitShareDraft } from "@/lib/share-draft";

const first = `ih1.${"a".repeat(64)}`;
const second = `ih1.${"b".repeat(64)}`;
const prefs = "/api/user-center/preferences";
const request = vi.fn<typeof fetch>();
let current = first;
const matches = vi.fn(
  (id: number, marker: string) => id === 1 && marker === current,
);

beforeEach(() => {
  current = first;
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("同用户重新登录和换用户都会重建表单", () => {
  const form = bindAccountForm(1, first, matches);
  expect(bindAccountForm(1, second, matches).key).not.toEqual(form.key);
  expect(bindAccountForm(2, first, matches).key).not.toEqual(form.key);
});

it("分享草稿换号后拒绝提交，切回原账号可用新会话提交保留的原文", async () => {
  const draft = Object.freeze({
    ownerId: 1,
    url: "https://example.test",
    recommendation: "原推荐语",
  });
  const signal = new AbortController().signal;
  const old = bindAccountForm(1, first, matches);
  current = second;
  const other = bindAccountForm(2, second, () => true);
  await expect(submitShareDraft(old, draft, signal)).resolves.toBeNull();
  await expect(submitShareDraft(other, draft, signal)).resolves.toBeNull();
  await expect(submitShareDraft(null, draft, signal)).resolves.toBeNull();
  expect(request).not.toHaveBeenCalled();
  const restored = bindAccountForm(1, second, matches);
  request.mockResolvedValueOnce(Response.json({ success: true }));
  await expect(
    submitShareDraft(restored, draft, signal),
  ).resolves.toMatchObject({ ok: true });
  const [path, init] = request.mock.calls[0];
  expect(path).toBe("/api/community/links");
  expect(JSON.parse(String(init?.body))).toEqual({
    url: draft.url,
    recommendation: draft.recommendation,
  });
  expect(new Headers(init?.headers).get("satoken")).toBe(second);
});

it("分享提交后换号，忽略迟到的成功结果并保留输入", async () => {
  const draft = {
    ownerId: 1,
    url: "https://example.test",
    recommendation: "待提交",
  };
  request.mockResolvedValueOnce(Response.json({ success: true }));
  const pending = submitShareDraft(
    bindAccountForm(1, first, matches),
    draft,
    new AbortController().signal,
  );
  current = second;
  await expect(pending).resolves.toBeNull();
  expect(draft.recommendation).toBe("待提交");
});

it("退出请求尚未完成，已卸载表单的迟到结果也不能触发跳转或主题变更", async () => {
  const form = bindAccountForm(1, first, matches);
  const detach = form.attach();
  request.mockResolvedValueOnce(
    Response.json({ success: true, data: { theme: "dark" } }),
  );
  const pending = form.request(prefs, { method: "PATCH" });
  detach();
  await expect(pending).resolves.toBeNull();
  expect(form.isCurrent()).toBe(false);
});

it("旧账号的偏好请求最后完成时不会覆盖新账号的表单", async () => {
  const old = bindAccountForm(1, first, matches);
  let release!: (response: Response) => void;
  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = old.request(prefs);
  current = second;
  const next = bindAccountForm(
    2,
    second,
    (id, marker) => id === 2 && marker === current,
  );
  request.mockResolvedValueOnce(Response.json({ data: { theme: "light" } }));
  expect((await next.request(prefs))?.body.data.theme).toBe("light");
  release(Response.json({ data: { theme: "dark" } }));
  await expect(pending).resolves.toBeNull();
  expect(new Headers(request.mock.calls[0][1]?.headers).get("satoken")).toBe(
    first,
  );
  expect(new Headers(request.mock.calls[1][1]?.headers).get("satoken")).toBe(
    second,
  );
});

const actions = [
  ["/api/charity-board", "GET"],
  ["/api/charity-board", "POST"],
  [prefs, "PATCH"],
  ["/api/user-center/identities", "GET"],
  ["/api/user-center/identities/providers", "GET"],
  ["/api/user-center/identities/github", "DELETE"],
  ["/oauth/bind/discord", "POST"],
] as const;

it.each(actions)("跨标签换号后，旧表单不能发起 %s %s", async (path, method) => {
  const form = bindAccountForm(1, first, matches);
  current = second;
  await expect(form.request(path, { method })).resolves.toBeNull();
  expect(matches).toHaveBeenCalledWith(1, first);
  expect(request).not.toHaveBeenCalled();
});

it.each(actions)(
  "读取 %s %s 响应正文期间换号时丢弃旧结果",
  async (path, method) => {
    const form = bindAccountForm(1, first, matches);
    const response = new Response();
    vi.spyOn(response, "json").mockImplementation(async () => {
      current = second;
      return {
        success: true,
        data: { language: "en", url: "https://example.test" },
      };
    });
    request.mockResolvedValueOnce(response);
    await expect(form.request(path, { method })).resolves.toBeNull();
    expect(form.isCurrent()).toBe(false);
  },
);

it("保存偏好时仅提交表单字段，不能携带个人简介或覆盖绑定的标记", async () => {
  const form = bindAccountForm(1, first, matches);
  const profile = {
    theme: "system",
    language: "zh",
    aiDefaultProvider: "gemini",
    bio: "个人资料",
    links: [],
  } as const;
  request.mockResolvedValueOnce(Response.json({ success: true }));
  await form.request(prefs, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", satoken: second },
    body: JSON.stringify(settingsPreferences(profile)),
  });
  const init = request.mock.calls[0][1];
  expect(new Headers(init?.headers).get("satoken")).toBe(first);
  expect(new Headers(init?.headers).get("Content-Type")).toBe(
    "application/json",
  );
  expect(JSON.parse(String(init?.body))).toEqual({
    theme: "system",
    language: "zh",
    aiDefaultProvider: "gemini",
  });
});
