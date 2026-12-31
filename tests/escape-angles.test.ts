import { describe, expect, it } from "vitest";

import { escapeAngles } from "@/scripts/lib/escape-angles.mjs";

describe("escapeAngles", () => {
  it("转义数字、逗号和运算符，单个类型参数与标签同形时保留", () => {
    expect(escapeAngles("Map<K, V> List<T> <8> <1,2,3> <x+y>")).toBe(
      "Map&lt;K, V&gt; List<T> &lt;8&gt; &lt;1,2,3&gt; &lt;x+y&gt;",
    );
  });

  it("保留带属性的 JSX、HTML 和已有实体", () => {
    const input =
      '<Card title="a b"><img src="a.png" /><a href="x">链接</a><br /></Card> &lt;8&gt;';
    expect(escapeAngles(input)).toBe(input);
  });

  it("正文中的占位符样例不被代码块覆盖，也不被替换为 undefined", () => {
    const input = [
      "__CODE_BLOCK_0__ 和 __CODE_BLOCK_123__",
      "示例 `<2>`，正文 <1,2>，__CODE_BLOCK__0__",
      "```md",
      "__CODE_BLOCK_1__ <3>",
      "```",
    ].join("\n");
    const expected = input.replace("<1,2>", "&lt;1,2&gt;");
    expect(escapeAngles(input)).toBe(expected);
    expect(escapeAngles(expected)).toBe(expected);
    expect(escapeAngles("__CODE_BLOCK_0__")).toBe("__CODE_BLOCK_0__");
  });

  it("围栏两侧未闭合的行内反引号不会导致代码块被占位符替换", () => {
    const input = "`abc\n```md\n<2>\n```\ndef`";
    expect(escapeAngles(input)).toBe(input);
  });

  it("混合 MDX 仅转义正文，重复执行保持相同输出", () => {
    const input = [
      "---",
      "title: 泛型",
      "---",
      '<Example lang="ts">',
      "Map<K, V> 与 `Map<K, V>`、`<8>`",
      "```ts",
      "const dict = new Map<K, V>();",
      "```",
      "</Example>",
      "范围 <1,2>。",
      "",
    ].join("\n");
    const output = escapeAngles(input);

    expect(output).toMatchInlineSnapshot(`
      "---
      title: 泛型
      ---
      <Example lang="ts">
      Map&lt;K, V&gt; 与 \`Map<K, V>\`、\`<8>\`
      \`\`\`ts
      const dict = new Map<K, V>();
      \`\`\`
      </Example>
      范围 &lt;1,2&gt;。
      "
    `);
    expect(escapeAngles(output)).toBe(output);
  });
});
