import updates from "@/generated/doc-updates.json";

const dates: Record<string, string> = updates;

// Fumadocs 的 path 保留实际文件后缀，未翻译时指向回退原文。
export function getDocUpdatedAt(path: string): string | undefined {
  return dates[path];
}
