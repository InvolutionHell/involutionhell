// 合法标签可带属性，属性段不能跨过下一个尖括号。
const VALID_TAG_LOOKAHEAD = /\/?[A-Za-z][A-Za-z0-9:_-]*([ \t][^<>]*)?\s*\/?>/;

export function escapeAngles(src) {
  // 示例文档可能原样包含占位符，恢复时只能替换本次生成的标记。
  let prefix = "__CODE_BLOCK_";
  while (src.includes(prefix)) prefix += "_";
  const blocks = [];
  function protect(code) {
    blocks.push(code);
    return `${prefix}${blocks.length - 1}__`;
  }
  // 行内反引号不能跨越围栏，否则恢复时会把内层标记写回文档。
  src = src
    .split(/(```[\s\S]*?```)/g)
    .map((part, i) =>
      i % 2 ? protect(part) : part.replace(/`[^`]*`/g, protect),
    )
    .join("");

  src = src
    .replace(/<\d[^>]*>/g, (m) =>
      m.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    )
    .replace(new RegExp(`<(?!${VALID_TAG_LOOKAHEAD.source})[^>]*>`, "g"), (m) =>
      m.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    );

  // 还原占位的代码块/行内代码
  return src.replace(
    new RegExp(`${prefix}(\\d+)__`, "g"),
    (_, i) => blocks[Number(i)],
  );
}
