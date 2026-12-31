import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const streamText = vi.fn();
const getModel = vi.fn();
const request = vi.fn<typeof fetch>();
const currentPageContext = vi.fn(async () => "");
const key = "fake-private-key";
const retrieveDocs = vi.fn<
  () => Promise<Array<{ title: string; excerpt: string; url: string }>>
>(async () => []);
const evidence = {
  title: "算法",
  url: "/zh/docs/algorithm",
  excerpt: "公开的资料片段",
};
const question = {
  id: "id",
  role: "user",
  parts: [{ type: "text", text: "什么是算法" }],
};

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText,
  convertToModelMessages: async (messages: unknown) => messages,
}));
vi.mock("@/lib/ai/models", () => ({
  getModel,
  requiresApiKey: (provider: string) => provider !== "intern",
}));
vi.mock("@/lib/ai/prompt", () => ({ buildSystemMessage: () => "test" }));
vi.mock("@/lib/ai/doc-retrieval", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/doc-retrieval")>()),
  currentPageContext,
  retrieveDocs,
}));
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
    request.mockResolvedValueOnce(new Response('0:"ok"\n'));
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

  it("Java 收到公开资料和纯文本，原始页面、系统参数与消息元数据不进入代理", async () => {
    retrieveDocs.mockResolvedValueOnce([evidence]);
    request.mockResolvedValueOnce(new Response('0:"ok"\n'));
    const result = await post({
      messages: [{ ...question, metadata: { secret: key } }],
      system: key,
      pageContext: { content: key, locale: "zh" },
    });
    expect(result.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
    expect(await result.text()).toContain("text-delta");
    const payload = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(Object.keys(payload)).toEqual(["messages"]);
    expect(payload.messages).toEqual([
      { role: "system", content: expect.stringContaining(evidence.url) },
      { role: "user", content: "什么是算法" },
    ]);
    expect(JSON.stringify(payload)).not.toContain(key);
    expect(getModel).not.toHaveBeenCalled();
  });

  it("没有跨页命中时也把服务器读取的当前页传给登录代理", async () => {
    request.mockResolvedValueOnce(new Response('0:"ok"\n'));
    currentPageContext.mockResolvedValueOnce(
      "<current-page>服务器正文</current-page>",
    );
    await post({
      messages: [question],
      system: key,
      pageContext: { slug: "page", title: key, description: key, content: key },
    });
    const payload = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(payload.messages[0]).toEqual({
      role: "system",
      content: expect.stringContaining("服务器正文"),
    });
    expect(JSON.stringify(payload)).not.toContain(key);
    expect(payload.messages[1]).toEqual({
      role: "user",
      content: "什么是算法",
    });
  });

  it("代理降级复用一次检索，存档保留原问题，不写入检索片段", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    currentPageContext.mockResolvedValueOnce(
      "<current-page>当前章节</current-page>",
    );
    retrieveDocs.mockResolvedValueOnce([evidence]);
    request
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    streamText.mockReturnValueOnce({
      toUIMessageStreamResponse: () => new Response("ok"),
    });
    await post({ messages: [question], pageContext: { slug: "chapter" } });
    expect(retrieveDocs).toHaveBeenCalledOnce();
    expect(currentPageContext).toHaveBeenCalledOnce();
    const options = streamText.mock.calls[0][0];
    expect(options.system).toContain(evidence.url);
    expect(options.system).toContain("当前章节");
    expect(options.messages).toEqual([question]);
    await options.onFinish({ text: "简要说明" });
    const saved = JSON.parse(String(request.mock.calls[1][1]?.body));
    expect(saved.userMessage).toBe("什么是算法");
    expect(JSON.stringify(saved)).not.toContain(evidence.excerpt);
    expect(JSON.stringify(saved)).not.toContain("当前章节");
  });

  it("带图请求保留全部消息部件并跳过纯文本代理", async () => {
    const parts = [
      ...question.parts,
      {
        type: "file",
        mediaType: "image/png",
        url: "data:image/png;base64,AA==",
      },
    ];
    streamText.mockReturnValueOnce({
      toUIMessageStreamResponse: () => new Response("ok"),
    });
    await post({ messages: [{ ...question, parts }] });
    expect(request).not.toHaveBeenCalled();
    expect(streamText.mock.calls[0][0].messages[0].parts).toEqual(parts);
  });
});
