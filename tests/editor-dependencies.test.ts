import { createRequire, findPackageJSON } from "node:module";
import { describe, expect, it } from "vitest";

// 从 Milkdown 实际使用的位置解析依赖。根目录的版本一致不代表编辑器内部也共享同一份构造函数。
const manifest = findPackageJSON(
  "@milkdown/prose",
  import.meta.resolve("@milkdown/kit/prose/view"),
);
if (!manifest) throw new Error("找不到 Milkdown 的 ProseMirror 适配层");
const prose = createRequire(manifest);
const view = createRequire(prose.resolve("prosemirror-view"));
const state = createRequire(prose.resolve("prosemirror-state"));

describe("Milkdown 编辑器依赖兼容性", () => {
  it("视图可以直接接收编辑器生成的文档片段", () => {
    const { Schema } = prose("prosemirror-model");
    const schema = new Schema({
      nodes: {
        doc: { content: "paragraph+" },
        paragraph: { content: "text*" },
        text: {},
      },
    });
    const paragraph = schema.node("paragraph", null, schema.text("正文"));
    const doc = schema.node("doc", null, [paragraph]);
    const { Fragment } = view("prosemirror-model");
    expect(Fragment.from(doc.content)).toBe(doc.content);
    expect(state("prosemirror-model").Fragment).toBe(Fragment);
  });

  it("输入事务生成的替换步骤同时被视图和编辑器识别", () => {
    const { Schema } = prose("prosemirror-model");
    const schema = new Schema({
      nodes: { doc: { content: "text*" }, text: {} },
    });
    const { EditorState } = prose("prosemirror-state");
    const initial = EditorState.create({ schema });
    const tr = initial.tr.insertText("测试");
    expect(tr.steps[0]).toBeInstanceOf(
      view("prosemirror-transform").ReplaceStep,
    );
    expect(tr.steps[0]).toBeInstanceOf(
      prose("prosemirror-transform").ReplaceStep,
    );
    expect(initial.apply(tr).doc.textContent).toBe("测试");
  });
});
