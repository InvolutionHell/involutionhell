import { describe, expect, it } from "vitest";
import { DefaultChatTransport, type UIMessage, type UIMessageChunk } from "ai";
import { javaMessages, chatResponse } from "@/lib/ai/chat-bridge";

const question: UIMessage = {
  id: "one",
  role: "user",
  parts: [
    { type: "text", text: "第一" },
    { type: "text", text: "句" },
  ],
  metadata: { internal: "private" },
};

async function decode(input: string) {
  const bytes = new TextEncoder().encode(input);
  // 逐字节分片，覆盖跨行、跨汉字和 JSON 转义字符的情况。
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (bytes.length > 1024) controller.enqueue(bytes);
      else for (const b of bytes) controller.enqueue(Uint8Array.of(b));
      controller.close();
    },
  });
  const response = chatResponse(
    new Response(body, {
      headers: {
        "Content-Type": "text/plain;charset=UTF-8",
        "X-Experimental-Stream-Data": "true",
      },
    }),
  );
  if (!response) throw new Error("缺少回复流");
  const transport = new DefaultChatTransport({ fetch: async () => response });
  const stream = await transport.sendMessages({
    chatId: "session",
    trigger: "submit-message",
    messageId: undefined,
    abortSignal: undefined,
    messages: [question],
  });
  const reader = stream.getReader();
  const result: UIMessageChunk[] = [];
  while (true) {
    const value = await reader.read();
    if (value.done) break;
    result.push(value.value);
  }
  return result;
}

describe("文档问答的流式协议", () => {
  it("Java 只接收用户与助手的文本，不带客户端扩展字段", () => {
    const parts: UIMessage["parts"] = [
      { type: "step-start" },
      { type: "text", text: "回答" },
    ];
    expect(
      javaMessages([question, { role: "assistant", id: "a", parts }]),
    ).toEqual([
      { role: "user", content: "第一句" },
      { role: "assistant", content: "回答" },
    ]);
    expect(javaMessages([{ ...question, role: "system" }])).toBeNull();
    expect(
      javaMessages([
        {
          ...question,
          parts: [
            ...question.parts,
            {
              type: "file",
              mediaType: "image/png",
              url: "data:image/png;base64,AA==",
            },
          ],
        },
      ]),
    ).toBeNull();
  });

  it("真实浏览器传输层能读取分片、空行和末尾无换行的中英文消息", async () => {
    const chunks = await decode('0:"中文"\r\n\n0:"text\\n\\"引用\\""');
    expect(chunks.map((c) => c.type)).toEqual([
      "start",
      "text-start",
      "text-delta",
      "text-delta",
      "text-end",
      "finish",
    ]);
    expect(
      chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])),
    ).toEqual(["中文", 'text\n"引用"']);
  });

  it.each([
    "",
    'e:"private"\n',
    '0:"正常"\ne:"private"',
    "0:private",
    '0:{"secret":"private"}',
    '0:"' + "a".repeat(65536) + '"',
  ])("空流、错误帧和超长帧不回显服务端数据 %#", async (input) => {
    const result = await decode(input);
    expect(result.at(-1)?.type).toBe("error");
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("新协议不重复转换，不传播身份头，非对话内容交给直连路径", async () => {
    const resp = chatResponse(
      new Response("data: [DONE]\n\n", {
        headers: {
          "x-vercel-ai-ui-message-stream": "v1",
          "Set-Cookie": "private",
        },
      }),
    );
    expect(await resp?.text()).toBe("data: [DONE]\n\n");
    expect(resp?.headers.has("set-cookie")).toBe(false);
    expect(
      chatResponse(
        new Response("proxy", { headers: { "content-type": "text/html" } }),
      ),
    ).toBeNull();
  });
});
