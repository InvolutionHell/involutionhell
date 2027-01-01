import type { UIMessage } from "ai";
import {
  inlineBytes,
  isAllowedAttachment,
  isImageAttachment,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_NAME,
} from "./attachment-policy";

// 允许一张 10 MiB 的图转为 Base64 后连同文本一起提交，限制按编码后的整份请求计算。
export const MAX_ASSISTANT_BYTES = 16 * 1024 * 1024;

// 不让 SDK 或后端代取浏览器给出的远程文件。图片组件可能把 JPEG 也标成 PNG，
// 校验真实的内联类型和申报类型属于同一类，不能将图片伪装为文本。
export function inlineAttachment({
  mediaType,
  url,
}: {
  mediaType: string;
  url: string;
}) {
  const comma = url.indexOf(",");
  if (comma < 0 || comma > 64 || comma === url.length - 1) return false;
  const payload = url.slice(comma + 1);
  if (payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload))
    return false;
  const prefix = url.slice(0, comma);
  if (!prefix.startsWith("data:") || !prefix.endsWith(";base64")) return false;
  const mime = prefix.slice(5, -7);
  if (isImageAttachment(mime)) return isImageAttachment(mediaType);
  return isAllowedAttachment(mime) && mime === mediaType;
}

const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;

// 只裁剪本次发送的副本。优先保留当前问题和最近的附件，历史原文仍可在页面查看和编辑。
export function chatPayload(
  messages: UIMessage[],
  fields: Record<string, unknown>,
  maxBytes = MAX_ASSISTANT_BYTES,
) {
  const selected = [];
  let remaining = maxBytes - bytes({ ...fields, messages: [] });
  for (
    let i = messages.length - 1;
    i >= Math.max(0, messages.length - 512);
    i--
  ) {
    const { id, role, parts } = messages[i];
    const current = i === messages.length - 1;
    const safe = [];
    const text = [];
    let attachmentBytes = 0;
    for (const part of parts) {
      if (part.type === "text") {
        text.push(part);
        safe.push(part);
        continue;
      }
      if (part.type !== "file" || attachmentBytes > MAX_ATTACHMENT_BYTES)
        continue;
      if (
        (part.filename?.length ?? 0) > MAX_ATTACHMENT_NAME ||
        !inlineAttachment(part)
      ) {
        if (current) return null;
        continue;
      }
      attachmentBytes += inlineBytes(part.url);
      safe.push(part);
    }

    // 单条消息按附件原始字节累计，先剔除超限的历史附件，再计算整包编码大小。
    const overLimit =
      attachmentBytes > MAX_ATTACHMENT_BYTES || safe.length > 128;
    if (current && overLimit) return null;
    const separator = selected.length ? 1 : 0;
    const outgoing = { id, role, parts: overLimit ? text : safe };
    let size = bytes(outgoing) + separator;
    if (!current && size > remaining && outgoing.parts.length > text.length) {
      outgoing.parts = text;
      size = bytes(outgoing) + separator;
    }
    if (size > remaining || outgoing.parts.length > 128) {
      if (current) return null;
      break;
    }
    if (!outgoing.parts.length && !current) continue;
    selected.push(outgoing);
    remaining -= size;
  }
  return { ...fields, messages: selected.reverse() };
}

// 追问只需要最近一次用户提问的文字。不要携带图片、较早对话或模型回复。
export function suggestionMessages(messages: UIMessage[]) {
  const last = messages.findLast((item) => item.role === "user");
  const parts =
    last?.parts
      .filter((part) => part.type === "text")
      .map(({ text }) => ({ type: "text" as const, text })) ?? [];
  return parts.length ? [{ role: "user" as const, parts }] : [];
}

export class AssistantInputError extends Error {}
