import { z } from "zod";

import {
  inlineBytes,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_NAME,
} from "./attachment-policy";
import { inlineAttachment, MAX_ASSISTANT_BYTES } from "./assistant-messages";

function invalid(status: 400 | 413) {
  return Response.json(
    {
      error: status === 413 ? "Request too large" : "Invalid assistant request",
    },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function readAssistantBody(
  req: Request,
): Promise<{ value: unknown } | { response: Response }> {
  if (!req.body) return { response: invalid(400) };
  const reader = req.body.getReader();
  const tooLarge = () => {
    void reader.cancel().catch(() => {});
    return { response: invalid(413) };
  };
  try {
    if (Number(req.headers.get("content-length")) > MAX_ASSISTANT_BYTES)
      return tooLarge();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let text = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_ASSISTANT_BYTES) return tooLarge();
      text += decoder.decode(value, { stream: true });
    }
    return { value: JSON.parse(text + decoder.decode()) };
  } catch {
    return { response: invalid(400) };
  } finally {
    reader.releaseLock();
  }
}

// 在分流前限定浏览器能提交的角色和内容。工具部件在 SDK 转换后可能生成独立的工具消息。
const message = z.object({
  id: z.string().optional(),
  role: z.enum(["user", "assistant"]),
});
const parts = z
  .array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("text"), text: z.string() }),
      z
        .object({
          type: z.literal("file"),
          mediaType: z.string(),
          url: z.string(),
          filename: z.string().max(MAX_ATTACHMENT_NAME).optional(),
        })
        .refine(inlineAttachment),
      // 允许流式历史里的展示部件，但不向模型或 Java 重放推理、来源和服务商元数据。
      z.object({
        type: z.enum([
          "step-start",
          "reasoning",
          "source-url",
          "source-document",
        ]),
      }),
    ]),
  )
  .max(128)
  .refine(
    (items) =>
      items.reduce(
        (sum, item) => sum + (item.type === "file" ? inlineBytes(item.url) : 0),
        0,
      ) <= MAX_ATTACHMENT_BYTES,
  )
  .transform((items) =>
    items.filter((item) => item.type === "text" || item.type === "file"),
  );
export const assistantRequest = z.object({
  messages: z
    .array(
      z.union([
        message.extend({ parts }),
        // 兼容仅带纯文本 content 的旧请求，不能借此绕过 parts 校验。
        message.extend({
          parts: z.undefined().optional(),
          content: z.string(),
        }),
      ]),
    )
    .max(512),
  system: z.string().max(16384).optional(),
  pageContext: z
    .object({
      title: z.string().max(4096).optional(),
      description: z.string().max(16384).optional(),
      content: z.string().optional(),
      slug: z.string().max(4096).optional(),
      locale: z.string().optional(),
    })
    .optional(),
  provider: z.enum(["intern", "openai", "gemini"]).optional(),
  apiKey: z.string().max(8192).optional(),
  chatId: z.string().max(512).optional(),
});
