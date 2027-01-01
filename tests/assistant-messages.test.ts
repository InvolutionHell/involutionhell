import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  chatPayload,
  suggestionMessages,
  inlineAttachment,
  MAX_ASSISTANT_BYTES,
} from "@/lib/ai/assistant-messages";
import { assistantRequest } from "@/lib/ai/assistant-request";
import { MAX_ATTACHMENT_BYTES } from "@/lib/ai/attachment-policy";

const image = {
  type: "file",
  mediaType: "image/png",
  url: "data:image/png;base64," + "AAAA".repeat(180),
} as const;
const question = (
  id: string,
  text: string,
  file?: typeof image,
): UIMessage => ({
  id,
  role: "user",
  parts: [...(file ? [file] : []), { type: "text", text }],
});
const size = (v: unknown) =>
  new TextEncoder().encode(JSON.stringify(v)).byteLength;

function withAttachments(...sizes: number[]) {
  const message = question("1", "附件问题");
  message.parts.unshift(
    ...sizes.map((bytes) => ({
      ...image,
      url: "data:image/png;base64," + Buffer.alloc(bytes).toString("base64"),
    })),
  );
  return message;
}

describe("助手发送给模型的历史", () => {
  it("正常多轮对话保持顺序，保留最近的合规附件", () => {
    const messages = [
      question("1", "前一个问题", image),
      question("2", "看图回答"),
    ];
    const body = { provider: "intern", chatId: "test" };
    expect(chatPayload(messages, body)).toEqual({ ...body, messages });
  });
  it("整段超出上限时先去除历史附件，不破坏页面原消息或当前问题", () => {
    const messages = [
      question("1", "先前图片", image),
      question("2", "新的图片", image),
    ];
    const expected = { messages: [question("1", "先前图片"), messages[1]] };
    const payload = chatPayload(messages, {}, size(expected));
    expect(payload).toEqual(expected);
    expect(messages[0].parts).toHaveLength(2);
    expect(messages[1].parts).toHaveLength(2);
    expect(chatPayload(messages, {}, size(expected) - 1)).toEqual({
      messages: [messages[1]],
    });
  });
  it("超大的新消息不会被静默截断，后续纯文字仍可以正常发送", () => {
    const invalid = question("1", "too long", image);
    const next = question("2", "正常问题");
    expect(chatPayload([invalid], {}, 180)).toBeNull();
    const payload = chatPayload([invalid, next], {}, 180);
    expect(payload?.messages.at(-1)).toEqual(next);
    expect(size(payload)).toBeLessThanOrEqual(180);
  });
  it("整包未满 16 MiB 时，当轮附件超出 10 MiB 一字节也要拒绝", () => {
    const messages = [withAttachments(MAX_ATTACHMENT_BYTES + 1)];
    expect(size({ messages })).toBeLessThan(MAX_ASSISTANT_BYTES);
    expect(assistantRequest.safeParse({ messages }).success).toBe(false);
    expect(chatPayload(messages, {}) === null).toBe(true);
  });
  it("多文件合计刚好 10 MiB 时原样保留，服务端校验通过", () => {
    const half = MAX_ATTACHMENT_BYTES / 2;
    const payload = chatPayload([withAttachments(half, half)], {});
    expect(payload?.messages[0].parts).toHaveLength(3);
    expect(assistantRequest.safeParse(payload).success).toBe(true);
  });
  it("多文件合计超限只移除历史附件，保留原文且下一轮仍可带图提问", () => {
    const half = MAX_ATTACHMENT_BYTES / 2;
    const history = withAttachments(half, half + 1);
    const next = question("2", "下一轮", image);
    const payload = chatPayload([history, next], {});
    expect(assistantRequest.safeParse(payload).success).toBe(true);
    expect(payload?.messages).toEqual([question("1", "附件问题"), next]);
    expect(history.parts).toHaveLength(3);
    expect(chatPayload([history], {}) === null).toBe(true);
  });
  it("不支持的附件不能滞留在下一轮网络请求", () => {
    const invalid: UIMessage = {
      id: "i",
      role: "user",
      parts: [
        {
          type: "file",
          mediaType: "application/octet-stream",
          url: "data:application/octet-stream;base64,AA==",
        },
      ],
    };
    expect(chatPayload([invalid], {})).toBeNull();
    const next = question("2", "下一条");
    expect(chatPayload([invalid, next], {})).toEqual({ messages: [next] });
  });
  it("历史达到条数上限后保留最新内容", () => {
    const messages = Array.from({ length: 520 }, (_, i) =>
      question(String(i), "test"),
    );
    expect(chatPayload(messages, {})?.messages).toEqual(messages.slice(-512));
  });
  it("追问只保留本次提问文字，去除上文、附件、服务商元信息和回答", () => {
    const messages: UIMessage[] = [
      question("1", "old"),
      question("2", "new", image),
      {
        id: "3",
        role: "assistant",
        parts: [{ type: "text", text: "assistant" }],
      },
    ];
    expect(suggestionMessages(messages)).toEqual([
      { role: "user", parts: [{ type: "text", text: "new" }] },
    ]);
    expect(
      suggestionMessages([{ id: "4", role: "user", parts: [image] }]),
    ).toEqual([]);
  });
  it("可用标准文本格式作为附件", () => {
    for (const type of ["text/markdown", "text/csv", "application/json"])
      expect(
        inlineAttachment({
          mediaType: type,
          url: "data:" + type + ";base64,QUJD",
        }),
      ).toBe(true);
  });
});
