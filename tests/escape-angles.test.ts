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
