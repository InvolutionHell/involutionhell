import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { getLocalImageUrls, useEditorStore } from "@/lib/editor-store";
import enMessages from "../messages/en.json";
import zhMessages from "../messages/zh.json";

const zh = zhMessages.editor.defaultMarkdown;
const en = enMessages.editor.defaultMarkdown;
const { getState } = useEditorStore;

describe("MarkdownEditor 的语言切换与草稿", () => {
  beforeEach(() => getState().reset());

  it("只填写元数据时，重挂仍使用当前语言的默认正文", () => {
    expect(getState().initializeMarkdown(zh)).toBe(zh);
    getState().setTitle("我的标题");
    expect(getState().initializeMarkdown(en)).toBe(en);
    expect(getState()).toMatchObject({
      title: "我的标题",
      markdown: en,
      hasEditedMarkdown: false,
    });
    expect(getState().initializeMarkdown(zh)).toBe(zh);
  });

  it.each([
    ["普通草稿", "# 草稿\n\n正文\n"],
    ["主动删空", ""],
    ["改回默认文案", zh],
    ["与序列化后的示例相同", zh + "\n"],
  ])("切换语言再还原时保留%s", (_, draft) => {
    getState().initializeMarkdown(zh);
    getState().setMarkdown("第一次编辑");
    getState().setMarkdown(draft);
    expect(getState().initializeMarkdown(en)).toBe(draft);
    expect(getState().initializeMarkdown(zh)).toBe(draft);
    expect(getState()).toMatchObject({
      markdown: draft,
      hasEditedMarkdown: true,
    });
  });

  it("清空全部内容后重置编辑标志，下一次打开重新跟随语言", () => {
    getState().initializeMarkdown(zh);
    getState().setMarkdown("草稿");
    getState().reset();
    expect(getState()).toMatchObject({
      markdown: "",
      hasEditedMarkdown: false,
    });
    expect(getState().initializeMarkdown(en)).toBe(en);
  });
});

describe("编辑器草稿图片", () => {
  afterEach(() => {
    getState().reset();
    vi.restoreAllMocks();
  });

  it("识别行内与块图片、去重，忽略正文中的示例和远程图片", () => {
    const schema = new Schema({
      nodes: {
        doc: { content: "block+" },
        paragraph: { group: "block", content: "inline*" },
        text: { group: "inline" },
        image: { group: "inline", inline: true, attrs: { src: {} } },
        "image-block": { group: "block", attrs: { src: {} } },
      },
    });
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [
        schema.text("![例子](blob:example)"),
        schema.node("image", { src: "blob:a" }),
        schema.node("image", { src: "blob:b" }),
        schema.node("image", { src: "https://example.test/image.png" }),
      ]),
      schema.node("image-block", { src: "blob:c" }),
      schema.node("image-block", { src: "blob:b" }),
    ]);
    expect(getLocalImageUrls(doc)).toEqual(
      new Set(["blob:a", "blob:b", "blob:c"]),
    );
  });

  it("删图后可撤销，切换语言重挂只释放最终未引用的图片", () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const file = new File(["image"], "test.png", { type: "image/png" });
    const url = getState().addImage(file);
    const unused = getState().addImage(file);
    const draft = `![图片](${url})`;
    getState().setMarkdown(draft, new Set([url]));
    getState().setMarkdown("");
    expect(getState().imageUrls.size).toBe(0);
    expect(getState().images.get(url)).toBe(file);
    expect(revoke).not.toHaveBeenCalled();

    getState().setMarkdown(draft, new Set([url]));
    getState().releaseUnusedImages();
    expect(getState().initializeMarkdown(en)).toBe(draft);
    expect(getState().imageUrls).toEqual(new Set([url]));
    expect(getState().images).toEqual(new Map([[url, file]]));
    expect(revoke.mock.calls).toEqual([[unused]]);
  });

  it.each([null, 2])("清空或换账号时释放全部图片，下一作者为 %s", (id) => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    getState().reset(1);
    const url = getState().addImage(new File(["image"], "test.png"));
    getState().setMarkdown(`![](${url})`, new Set([url]));
    getState().reset(id);
    expect(revoke.mock.calls).toEqual([[url]]);
    expect(getState().ownerId).toBe(id);
    expect(getState().images.size).toBe(0);
    expect(getState().imageUrls.size).toBe(0);
    expect(getState().initializeMarkdown(en)).toBe(en);
  });
});
