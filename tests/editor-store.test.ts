import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "@/lib/editor-store";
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
