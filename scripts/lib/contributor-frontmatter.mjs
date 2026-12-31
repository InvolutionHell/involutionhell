import matter from "gray-matter";

export function parseDocFrontmatter(content) {
  const parsed = matter(content);
  const data = parsed.data || {};
  const docId = typeof data.docId === "string" ? data.docId.trim() : "";
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const isTranslation =
    typeof data.translatedFrom === "string" && data.translatedFrom.length > 0;
  return {
    docId: docId || null,
    title: title || null,
    isTranslation,
    frontmatter: data,
  };
}

export function contributorSkipReason({ docId, isTranslation }, path) {
  if (!docId) return `  ⚠️ 跳过 ${path}：缺少 docId`;
  if (isTranslation) return `  ⏭  跳过翻译版：${path}`;
  return null;
}
