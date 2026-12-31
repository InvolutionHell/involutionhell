import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorPageClient } from "@/app/[locale]/editor/EditorPageClient";
import type { MarkdownEditorHandle } from "@/app/components/MarkdownEditor";
import { useEditorStore } from "@/lib/editor-store";
import { SESSION_MARKER_KEY } from "@/lib/browser-session";
import en from "../messages/en.json";

const editor = {
  getSnapshot: vi.fn<MarkdownEditorHandle["getSnapshot"]>(),
};
let publish: () => Promise<void>;
const push = vi.fn();
const marker = `ih1.${"a".repeat(64)}`;
const request = vi.fn(async (_url: string, _init: RequestInit) =>
  Response.json({
    success: true,
    data: { slug: "test", authorUsername: "test" },
  }),
);

vi.mock("@/lib/editor-store", async (importOriginal) => {
  const { useEditorStore } =
    await importOriginal<typeof import("@/lib/editor-store")>();
  // 静态渲染默认读取初始状态，此处模拟客户端读取编辑中的真实草稿。
  return {
    useEditorStore: Object.assign(
      () => useEditorStore.getState(),
      useEditorStore,
    ),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({
    matchesSession: (id: number, value: string) => id === 1 && value === marker,
  }),
}));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/components/EditorMetadataForm", () => ({
  EditorMetadataForm: () => null,
}));
vi.mock("@/app/components/MarkdownEditor", () => ({
  MarkdownEditor: ({ ref }: { ref: { current: typeof editor } }) => {
    ref.current = editor;
    return null;
  },
}));
vi.mock("@/app/components/ui/button", () => ({
  Button: ({
    children,
    onClick,
  }: {
    children: string;
    onClick: typeof publish;
  }) => {
    if (children === "publish") publish = onClick;
    return null;
  },
}));

beforeEach(() => {
  useEditorStore.getState().reset(1);
  useEditorStore.getState().setTitle("Test title");
  useEditorStore.getState().initializeMarkdown(en.editor.defaultMarkdown);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === SESSION_MARKER_KEY ? marker : null),
  });
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("alert", vi.fn());
  renderToStaticMarkup(
    createElement(EditorPageClient, {
      user: {
        id: 1,
        username: "test",
        displayName: "Test",
        enabled: true,
        roles: [],
        permissions: [],
        avatarUrl: null,
        email: null,
        githubId: null,
      },
    }),
  );
});

afterEach(() => {
  useEditorStore.getState().reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it.each(["连续输入的最后一个字", ""])(
  "updated 防抖结束前发布，按最新正文 %j 提交，跳过刚删除的图片",
  async (draft) => {
    const url = useEditorStore
      .getState()
      .addImage(new File(["image"], "test.png"));
    useEditorStore.getState().setMarkdown(`![](${url})`, new Set([url]));
    editor.getSnapshot.mockReturnValue({
      markdown: draft,
      imageUrls: new Set(),
    });
    await publish();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe("/api/posts");
    expect(JSON.parse(String(request.mock.calls[0][1].body)).contentMd).toBe(
      draft,
    );
    expect(useEditorStore.getState().images.size).toBe(0);
  },
);

it("重挂后发布时只上传一次，替换正文中所有引用", async () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const file = new File(["image"], "test.png", { type: "image/png" });
  const url = useEditorStore.getState().addImage(file);
  const markdown = `![a](${url})\n\n![b](${url})`;
  useEditorStore.getState().setMarkdown(markdown, new Set([url]));
  useEditorStore.getState().releaseUnusedImages();
  editor.getSnapshot.mockReturnValue({
    markdown: useEditorStore.getState().initializeMarkdown("示例"),
    imageUrls: new Set([url]),
  });
  const publicUrl = "https://cdn.example.test/test.png";
  const uploadUrl = "https://upload.example.test/test.png";
  request
    .mockResolvedValueOnce(Response.json({ uploadUrl, publicUrl }))
    .mockResolvedValueOnce(new Response());
  await publish();

  expect(request.mock.calls.map(([path]) => path)).toEqual([
    "/api/upload",
    uploadUrl,
    "/api/posts",
  ]);
  expect(request.mock.calls[1][1].body).toBe(file);
  expect(request.mock.calls[0][1].headers).toMatchObject({
    "x-satoken": marker,
  });
  expect(request.mock.calls[2][1].headers).toMatchObject({ satoken: marker });
  expect(JSON.parse(String(request.mock.calls[2][1].body)).contentMd).toBe(
    markdown.replaceAll(url, publicUrl),
  );
  expect(revoke.mock.calls).toEqual([[url]]);
  expect(useEditorStore.getState()).toMatchObject({
    ownerId: 1,
    title: "",
    markdown: "",
    hasEditedMarkdown: false,
  });
  expect(push).toHaveBeenCalledWith("/u/test/posts/test");
});

it("缺少任一图片文件时阻止整次发布，不提前上传其他图片", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const url = useEditorStore
    .getState()
    .addImage(new File(["image"], "test.png", { type: "image/png" }));
  editor.getSnapshot.mockReturnValue({
    markdown: `![](${url})\n\n![](blob:lost)`,
    imageUrls: new Set([url, "blob:lost"]),
  });
  await publish();
  expect(request).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith("errors.publishFailed");
  expect(console.error).toHaveBeenCalledWith(
    "发布失败:",
    new Error("errors.missingImage"),
  );
  expect(useEditorStore.getState().images.has(url)).toBe(true);
});

it("上传失败仍可重试，保留图片和草稿", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const file = new File(["image"], "test.png", { type: "image/png" });
  const url = useEditorStore.getState().addImage(file);
  const markdown = `![](${url})`;
  useEditorStore.getState().setMarkdown(markdown, new Set([url]));
  editor.getSnapshot.mockReturnValue({ markdown, imageUrls: new Set([url]) });
  request.mockResolvedValueOnce(
    Response.json({ error: "失败" }, { status: 500 }),
  );
  await publish();
  expect(request).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState().images.get(url)).toBe(file);
  expect(useEditorStore.getState().markdown).toBe(markdown);
  expect(push).not.toHaveBeenCalled();
});

it("其他标签页在发布前切换账号时，保留草稿且不上传图片或正文", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const file = new File(["image"], "test.png", { type: "image/png" });
  const url = useEditorStore.getState().addImage(file);
  const markdown = `![](${url})`;
  useEditorStore.getState().setMarkdown(markdown, new Set([url]));
  editor.getSnapshot.mockReturnValue({ markdown, imageUrls: new Set([url]) });
  vi.stubGlobal("localStorage", { getItem: () => `ih1.${"b".repeat(64)}` });
  await publish();
  expect(request).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith(
    "发布失败:",
    new Error("errors.sessionChanged"),
  );
  expect(useEditorStore.getState().markdown).toBe(markdown);
  expect(useEditorStore.getState().images.get(url)).toBe(file);
});

it("上传中切换账号，不会用新账号提交旧文章", async () => {
  const file = new File(["image"], "test.png", { type: "image/png" });
  const url = useEditorStore.getState().addImage(file);
  editor.getSnapshot.mockReturnValue({
    markdown: `![](${url})`,
    imageUrls: new Set([url]),
  });
  request
    .mockResolvedValueOnce(
      Response.json({
        uploadUrl: "https://upload.example.test/",
        publicUrl: "https://cdn.example.test/",
      }),
    )
    .mockImplementationOnce(async () => {
      useEditorStore.getState().reset(2);
      useEditorStore.getState().setTitle("新用户");
      return new Response();
    });
  await publish();
  expect(request).toHaveBeenCalledTimes(2);
  expect(useEditorStore.getState().title).toBe("新用户");
  expect(push).not.toHaveBeenCalled();
});

it.each([1, 2])("旧发布请求返回时不得清空用户 %i 的新草稿", async (author) => {
  editor.getSnapshot.mockReturnValue({
    markdown: "旧正文",
    imageUrls: new Set(),
  });
  const pending = publish();
  useEditorStore.getState().reset(author);
  useEditorStore.getState().setTitle("新文章");
  const url = useEditorStore
    .getState()
    .addImage(new File(["新图片"], "new.png"));
  await pending;
  expect(request).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState().title).toBe("新文章");
  expect(useEditorStore.getState().images.has(url)).toBe(true);
  expect(push).not.toHaveBeenCalled();
});

it("发布等待期间继续输入时保留草稿", async () => {
  editor.getSnapshot.mockReturnValue({
    markdown: "已发布",
    imageUrls: new Set(),
  });
  const pending = publish();
  editor.getSnapshot.mockReturnValue({
    markdown: "已发布并补充",
    imageUrls: new Set(),
  });
  useEditorStore.getState().setMarkdown("已发布并补充");
  await pending;
  expect(useEditorStore.getState().markdown).toBe("已发布并补充");
  expect(push).toHaveBeenCalledWith("/u/test/posts/test");
});
