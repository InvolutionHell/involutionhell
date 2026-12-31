import type { Root } from "mdast";
import { visit } from "unist-util-visit";

export function remarkReadingTime() {
  return (tree: Root, file: { data: Record<string, unknown> }) => {
    let units = 0;
    visit(tree, (node) => {
      if (
        node.type !== "text" &&
        node.type !== "inlineCode" &&
        node.type !== "code"
      )
        return;

      const han = node.value.match(/\p{Script=Han}/gu)?.length ?? 0;
      const words =
        node.value.replace(/\p{Script=Han}/gu, " ").match(/[\p{L}\p{N}]+/gu)
          ?.length ?? 0;
      units += (han + words * 2) * (node.type === "code" ? 0.5 : 1);
    });
    file.data.readingMinutes = Math.max(1, Math.ceil(units / 400));
  };
}
