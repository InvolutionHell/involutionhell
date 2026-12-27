// 合法标签可带属性，属性段不能跨过下一个尖括号。
const VALID_TAG_LOOKAHEAD = /\/?[A-Za-z][A-Za-z0-9:_-]*([ \t][^<>]*)?\s*\/?>/;

export function escapeAngles(src) {
  // 粗粒度：把代码块剥离（防止误替换），留下占位符
  const blocks = [];
  src = src.replace(/```[\s\S]*?```/g, (m) => {
    blocks.push(m);
    return `__CODE_BLOCK_${blocks.length - 1}__`;
  });

  // 行内代码也剥离
  src = src.replace(/`[^`]*`/g, (m) => {
    blocks.push(m);
    return `__CODE_BLOCK_${blocks.length - 1}__`;
  });

  src = src
    .replace(/<\d[^>]*>/g, (m) =>
      m.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    )
    .replace(new RegExp(`<(?!${VALID_TAG_LOOKAHEAD.source})[^>]*>`, "g"), (m) =>
      m.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    );

  // 还原占位的代码块/行内代码
  return src.replace(/__CODE_BLOCK_(\d+)__/g, (_, i) => blocks[Number(i)]);
}
