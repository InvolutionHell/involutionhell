import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { describe, expect, it } from "vitest";

// 经过实际的 Markdown、KaTeX 和 HTML 解析链路，防止上游间接依赖换代后只通过类型检查。
function render(source: string) {
  return renderToStaticMarkup(
    <Markdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
      {source}
    </Markdown>,
  );
}

describe("文档数学公式", () => {
  it("保留中文、行内分数、比较符和无障碍公式标记", () => {
    const html = render("范围 $0 < x < \\frac{1}{2}$ 内。");
    expect(html).toContain("范围 ");
    expect(html).toContain(" 内。");
    expect(html).toContain('class="katex-mathml"');
    expect(html).toContain("<mfrac>");
    expect(html).not.toContain("katex-error");
    expect(html).not.toContain("katex-display");
  });

  it("区分独立公式和代码中的原始公式", () => {
    const html = render("$$\nx^2 + y^2 = 1\n$$\n\n`$x^2$`");
    expect(html).toContain('class="katex-display"');
    expect(html).toContain("<msup>");
    expect(html).toContain("<code>$x^2$</code>");
  });
});
