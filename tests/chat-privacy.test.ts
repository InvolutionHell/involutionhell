import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const streamText = vi.fn();
const getModel = vi.fn();
const request = vi.fn<typeof fetch>();
const key = "fake-private-key";

vi.mock("ai", () => ({
  streamText,
  convertToModelMessages: async (messages: unknown) => messages,
}));
vi.mock("@/lib/ai/models", () => ({
  getModel,
  requiresApiKey: (provider: string) => provider !== "intern",
}));
vi.mock("@/lib/ai/prompt", () => ({ buildSystemMessage: () => "test" }));
vi.mock("@/lib/source", () => ({ source: {} }));
vi.mock("@/lib/server-auth", () => ({ resolveUserId: async () => BigInt(1) }));
vi.mock("@/lib/rate-limit", () => ({
  limitChat: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));

const { POST } = await import("@/app/api/chat/route");

const post = (options: object) =>
  POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "x-satoken": "fake-auth" },
      body: JSON.stringify({ messages: [], ...options }),
    }),
  );

describe("对话密钥隔离", () => {
  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "https://backend.invalid");
    vi.stubGlobal("fetch", request);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("登录用户使用自有密钥时跳过站点模型代理，历史保存不包含密钥", async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const stream = vi.fn().mockReturnValue(new Response("ok"));
    streamText.mockReturnValueOnce({ toUIMessageStreamResponse: stream });
    const result = await post({ provider: "openai", apiKey: key });
    expect(result.ok).toBe(true);
    expect(getModel).toHaveBeenCalledWith("openai", key);
    expect(request).not.toHaveBeenCalled();

    const options = streamText.mock.calls[0][0];
    await options.onFinish({ text: "answer" });
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toBe(
      "https://backend.invalid/api/chat/sessions/save",
    );
    expect(JSON.stringify(request.mock.calls)).not.toContain(key);

    const error = new Error("API key " + key);
    options.onError({ error });
    expect(stream.mock.calls[0][0].onError(error)).not.toContain(key);
    expect(
      vi.mocked(console.error).mock.calls.flat().map(String).join(),
    ).not.toContain(key);
  });

  it("模型初始化失败不回显第三方异常中的密钥", async () => {
    getModel.mockImplementationOnce(() => {
      throw new Error("Invalid API key " + key);
    });
    const result = await post({ provider: "gemini", apiKey: key });
    expect(result.status).toBe(400);
    expect(await result.text()).not.toContain(key);
    expect(
      vi.mocked(console.error).mock.calls.flat().map(String).join(),
    ).not.toContain(key);
    expect(request).not.toHaveBeenCalled();
  });

  it("内置模型仅代理受支持的请求字段，禁止重定向", async () => {
    request.mockResolvedValueOnce(new Response("ok"));
    await post({
      provider: "intern",
      pageContext: { title: "page" },
      other: key,
    });
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://backend.invalid/openai/responses/stream");
    expect(JSON.parse(String(init?.body))).toEqual({ messages: [] });
    expect(init?.redirect).toBe("error");
    expect(getModel).not.toHaveBeenCalled();
  });
});
