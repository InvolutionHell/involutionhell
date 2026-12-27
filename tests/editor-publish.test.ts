import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { EditorPageClient } from "@/app/[locale]/editor/EditorPageClient";
import en from "../messages/en.json";

const editor = {
  getMarkdown: vi.fn<() => string>(),
  removeUnreferencedImages: vi.fn(() => 0),
  getImages: () => new Map(),
};
let publish: () => Promise<void>;

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: () => ({
    title: "Test title",
    description: "",
    tags: [],
    filename: "",
    markdown: en.editor.defaultMarkdown,
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(["连续输入的最后一个字", ""])(
  "updated 防抖结束前发布，用最新正文 %j 清理图片并提交",
  async (draft) => {
    const post = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({
        success: true,
        data: { slug: "test", authorUsername: "test" },
      }),
    );
    vi.stubGlobal("localStorage", { getItem: () => "test" });
    vi.stubGlobal("fetch", post);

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
    editor.getMarkdown.mockReturnValue(draft);
    await publish();

    expect(editor.removeUnreferencedImages).toHaveBeenCalledWith(draft);
    expect(JSON.parse(String(post.mock.calls[0][1].body)).contentMd).toBe(
      draft,
    );
  },
);
