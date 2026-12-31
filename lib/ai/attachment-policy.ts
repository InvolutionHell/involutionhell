export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_NAME = 512;

const images = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const documents = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

export function isImageAttachment(mediaType: string): boolean {
  return images.has(mediaType);
}

export function isAllowedAttachment(mediaType: string): boolean {
  return isImageAttachment(mediaType) || documents.has(mediaType);
}

export type AttachmentIssue = "type" | "empty" | "name" | "size";

interface DraftAttachment {
  file?: { size: number };
  content?: readonly { type: string; image?: string; data?: unknown }[];
}

export function inlineBytes(url: string) {
  const comma = url.indexOf(",");
  if (comma < 0 || !url.startsWith("data:")) return 0;
  const padding = url.endsWith("==") ? 2 : url.endsWith("=") ? 1 : 0;
  return ((url.length - comma - 1) / 4) * 3 - padding;
}

function draftBytes(attachment: DraftAttachment): number {
  if (attachment.file) return attachment.file.size;
  // 编辑旧消息时，SDK 只保留内联地址。直接由 Base64 长度还原字节数，避免再次解码大图。
  let bytes = 0;
  for (const part of attachment.content ?? []) {
    const url =
      part.type === "image"
        ? part.image
        : part.type === "file"
          ? part.data
          : null;
    if (typeof url === "string") bytes += inlineBytes(url);
  }
  return bytes;
}

// 一次粘贴作为一批处理，避免只加入部分文件。普通文本交由输入框原样处理。
export function attachmentPasteIssue(
  files: readonly { type: string; name: string; size: number }[],
  draft: readonly DraftAttachment[],
): AttachmentIssue | null {
  if (!files.length) return null;
  let bytes = draft.reduce((sum, item) => sum + draftBytes(item), 0);
  for (const file of files) {
    if (!isAllowedAttachment(file.type)) return "type";
    if (!file.size) return "empty";
    if (file.name.length > MAX_ATTACHMENT_NAME) return "name";
    bytes += file.size;
    if (bytes > MAX_ATTACHMENT_BYTES) return "size";
  }
  return null;
}
