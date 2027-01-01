import { MAX_ASSISTANT_BYTES } from "@/lib/ai/assistant-messages";
import { describe, expect, it, vi } from "vitest";
import {
  assistantRequest,
  readAssistantBody,
} from "@/lib/ai/assistant-request";

function fixture(chunks: Uint8Array[], size?: number) {
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift();
      if (next) controller.enqueue(next);
      else controller.close();
    },
    cancel,
  });
  // Node 原生 Request 在使用流时要求声明半双工。
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    duplex: "half",
    body: stream,
    headers: size === undefined ? {} : { "content-length": String(size) },
  };
  return { request: new Request("http://localhost/api/chat", init), cancel };
}

describe("助手请求边界", () => {
  it("UTF-8 跨块也能完整读取", async () => {
    const json = JSON.stringify({ messages: [], system: "简体中文" });
    const bytes = new TextEncoder().encode(json);
    const { request } = fixture(Array.from(bytes, (b) => Uint8Array.of(b)));
    expect(await readAssistantBody(request)).toEqual({
      value: JSON.parse(json),
    });
  });
  it("超大声明提前终止，实际字节超出也会中止读取", async () => {
    for (const fixtureData of [
      fixture([Uint8Array.of(123)], MAX_ASSISTANT_BYTES + 1),
      fixture([new Uint8Array(MAX_ASSISTANT_BYTES + 1), Uint8Array.of(123)], 1),
    ]) {
      const result = await readAssistantBody(fixtureData.request);
      if (!("response" in result)) throw Error("未拒绝");
      expect(result.response.status).toBe(413);
      expect(result.response.headers.get("cache-control")).toContain(
        "no-store",
      );
      expect(fixtureData.cancel).toHaveBeenCalledOnce();
    }
  });
  it("解码错误只返回通用信息", async () => {
    const { request } = fixture([Uint8Array.of(0xff)]);
    const result = await readAssistantBody(request);
    if (!("response" in result)) throw Error("未拒绝");
    expect(result.response.status).toBe(400);
    expect(await result.response.json()).toEqual({
      error: "Invalid assistant request",
    });
  });

  it.each([
    ["image/png", "data:image/png;base64,AAAA", true],
    ["image/png", "data:image/jpeg;base64,AAAA", true],
    ["application/pdf", "data:application/pdf;base64,QUJD", true],
    ["text/plain", "data:text/plain;base64,QQ==", true],
    ["text/plain", "data:image/png;base64,AAAA", false],
    ["image/png", "data:image/png;base64,not-base64", false],
    ["image/png", "https://files.invalid/sample.png", false],
    ["image/png", "data:image/svg+xml;base64,QUJD", false],
  ])("附件类型 %s 和来源 %s", (mediaType, url, expected) => {
    const item = { role: "user", parts: [{ type: "file", mediaType, url }] };
    expect(assistantRequest.safeParse({ messages: [item] }).success).toBe(
      expected,
    );
  });

  it("整条消息的附件大小与草稿保持相同上限", () => {
    const payload = "data:image/png;base64," + "A".repeat(4 * 1024 * 1024);
    const file = { type: "file", mediaType: "image/png", url: payload };
    const test = (count: number) =>
      assistantRequest.safeParse({
        messages: [{ role: "user", parts: Array(count).fill(file) }],
      }).success;
    expect(test(3)).toBe(true);
    expect(test(4)).toBe(false);
  });

  it("普通问题可以提交，过长历史和异常服务商在推理前拒绝", () => {
    const item = { role: "user", content: "hello" };
    expect(assistantRequest.safeParse({ messages: [item] }).success).toBe(true);
    expect(
      assistantRequest.safeParse({ messages: Array(513).fill(item) }).success,
    ).toBe(false);
    expect(
      assistantRequest.safeParse({ messages: [item], provider: "unknown" })
        .success,
    ).toBe(false);
  });
});
