import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  chatPayload,
  suggestionMessages,
  inlineAttachment,
} from "@/lib/ai/assistant-messages";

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
