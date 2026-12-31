// 投稿页和文档校验共用同一套摘要要求，路径以仓库根目录为起点。
export const MIN_DESCRIPTION_LENGTH = 60;

/** @param {string} relPath 文档相对路径 */
export function isDescriptionExempt(relPath) {
  // Git 输出使用正斜线，本地遍历在 Windows 上使用反斜线。
  const path = relPath.replaceAll("\\", "/");
  return (
    path.startsWith("content/docs/career/interview-prep/leetcode/") ||
    path.endsWith("_translated.md") ||
    path.endsWith("_translated.mdx")
  );
}
