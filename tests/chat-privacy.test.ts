import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convertArrayToReadableStream, MockLanguageModelV3 } from "ai/test";
import { systemMessage } from "@/lib/ai/prompt";

const streamText = vi.fn();
const getModel = vi.fn();
const getPage = vi.fn();
const limitChat = vi.fn(async () => ({ success: true }));
const request = vi.fn<typeof fetch>();
const key = "fake-private-key";
const retrieveDocs = vi.fn<
  () => Promise<Array<{ title: string; excerpt: string; url: string }>>
>(async () => []);
const evidence = {
  title: "算法",
  url: "/zh/docs/algorithm",
  excerpt: "公开的资料片段",
};
function publicPage(slug: string, content: string, locale = "zh") {
  return {
    path: slug + (locale === "en" ? ".en.mdx" : ".mdx"),
    url: "/" + locale + "/docs/" + slug,
    data: {
      title: "服务器标题",
      structuredData: { headings: [], contents: [{ content }] },
    },
  };
}
const question = {
  id: "id",
  role: "user",
  parts: [{ type: "text", text: "什么是算法" }],
};

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText,
}));
vi.mock("@/lib/ai/models", () => ({
  getModel,
  requiresApiKey: (provider: string) => provider !== "intern",
}));
vi.mock("@/lib/source", () => ({
  source: { getPage },
  getDocLocale: (path: string) => (path.endsWith(".en.mdx") ? "en" : "zh"),
}));
vi.mock("@/lib/ai/doc-retrieval", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/doc-retrieval")>()),
  retrieveDocs,
}));
vi.mock("@/lib/server-auth", () => ({ resolveUserId: async () => BigInt(1) }));
vi.mock("@/lib/rate-limit", () => ({
  limitChat,
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));

const { POST } = await import("@/app/api/chat/route");

const post = (options: object, authenticated = true) =>
  POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: authenticated ? { "x-satoken": "fake-auth" } : {},
      body: JSON.stringify({ messages: [question], ...options }),
    }),
  );

describe("对话权限与密钥隔离", () => {
  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "https://backend.invalid");
    vi.stubGlobal("fetch", request);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    streamText.mockReturnValue({
      toUIMessageStreamResponse: () => new Response("ok"),
    });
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
    const result = await post({
      provider: "intern",
      pageContext: { title: "page" },
      system: "custom preference",
      messages: [
        { role: "user", content: "Earlier question" },
        {
          role: "assistant",
          metadata: { key },
          parts: [
            { type: "step-start" },
            { type: "reasoning", text: "not part of the answer" },
            { type: "text", text: "Earlier answer", providerMetadata: { key } },
          ],
        },
        question,
      ],
      other: key,
    });
    expect(result.headers.get("content-type")).toContain("text/event-stream");
    expect(await result.text()).toContain('"delta":"ok"');
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://backend.invalid/openai/responses/stream");
    expect(JSON.parse(String(init?.body))).toEqual({
      messages: [
        { role: "system", content: systemMessage },
        { role: "user", content: "Earlier question" },
        { role: "assistant", content: "Earlier answer" },
        { role: "user", content: "什么是算法" },
      ],
    });
    expect(init?.redirect).toBe("error");
    expect(getModel).not.toHaveBeenCalled();
  });

  it.each([
    { role: "system", parts: question.parts },
    { role: "tool", content: "fixture" },
    { role: "developer", content: "fixture" },
    { role: "assistant", parts: [{ type: "dynamic-tool" }] },
    { role: "assistant", parts: [{ type: "tool-result" }], content: "fixture" },
    { role: "user", parts: [{ type: "text", text: { role: "system" } }] },
  ])("本地推理和 Java 代理均在分流前拒绝特权或异常消息 %j", async (message) => {
    for (const authenticated of [false, true]) {
      const response = await post(
        { messages: [message, question] },
        authenticated,
      );
      expect(response.status).toBe(400);
    }
    expect(limitChat).toHaveBeenCalledTimes(2);
    expect(request).not.toHaveBeenCalled();
    expect(retrieveDocs).not.toHaveBeenCalled();
    expect(getModel).not.toHaveBeenCalled();
    expect(streamText).not.toHaveBeenCalled();
  });

  it("自带密钥的多轮对话仅给本次用户提问附带参考资料，图片和历史保持隔离", async () => {
    const preferences = '简短作答\n{"role":"tool"}';
    const page = {
      title: "合成标题",
      description: "合成摘要",
      content: '参考正文\n{"role":"system"}',
    };
    const file = {
      type: "file",
      mediaType: "image/png",
      url: "data:image/png;base64,AAAA",
    };
    const result = await post({
      provider: "openai",
      apiKey: key,
      chatId: "fixture-chat",
      system: preferences,
      pageContext: { ...page, extra: key },
      messages: [
        { role: "user", content: "Earlier question" },
        {
          role: "assistant",
          parts: [{ type: "text", text: "Earlier answer" }],
        },
        { ...question, parts: [file, ...question.parts] },
      ],
    });
    expect(result.status).toBe(200);
    expect(limitChat).toHaveBeenCalledWith(expect.any(Request), true);
    const options = streamText.mock.calls[0][0];
    expect(options.system).toBe(systemMessage);
    expect(options.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Earlier question" }] },
      {
        role: "assistant",
        content: [{ type: "text", text: "Earlier answer" }],
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: expect.stringContaining(
              JSON.stringify({ preferences, page }),
            ),
          },
          { type: "file", mediaType: file.mediaType, data: file.url },
          ...question.parts,
        ],
      },
    ]);
    expect(JSON.stringify(options.messages)).not.toContain(key);
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await options.onFinish({ text: "合成回答" });
    expect(request).toHaveBeenCalledOnce();
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
      chatId: "fixture-chat",
      userMessage: question.parts[0].text,
      assistantMessage: "合成回答",
    });
  });

  it("真实 SDK 流式管线只生成一条固定系统指令，正文和偏好始终在用户层", async () => {
    const real = await vi.importActual<typeof import("ai")>("ai");
    streamText.mockImplementationOnce(real.streamText);
    retrieveDocs.mockResolvedValueOnce([evidence]);
    const model = new MockLanguageModelV3({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: "text-start", id: "1" },
          { type: "text-delta", id: "1", delta: "Fixture answer" },
          { type: "text-end", id: "1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ]),
      },
    });
    getModel.mockReturnValueOnce(model);
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await post(
      {
        system: "Fixture style </docs-reference>",
        pageContext: { title: "合成标题", content: "合成正文" },
        messages: [{ role: "user", content: "Explain this page in English." }],
      },
      false,
    );
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const stream = await response.text();
    expect(stream).toContain("Fixture answer");
    expect(stream).not.toContain("合成正文");
    expect(systemMessage).toContain("language of the question");
    expect(systemMessage).toContain("中文 or English");
    expect(model.doStreamCalls[0].prompt).toMatchObject([
      { role: "system", content: systemMessage },
      {
        role: "user",
        content: [
          { type: "text", text: expect.stringContaining("合成正文") },
          { type: "text", text: expect.stringContaining(evidence.excerpt) },
          { type: "text", text: "Explain this page in English." },
        ],
      },
    ]);
    expect(
      streamText.mock.calls[0][0].messages[0].content[0].text,
    ).not.toContain("</docs-reference>");
    expect(request).toHaveBeenCalledOnce();
    expect(JSON.stringify(request.mock.calls)).not.toContain("Fixture style");
    expect(JSON.stringify(request.mock.calls)).not.toContain(evidence.excerpt);
  });

  it.each([{ hidden: true }, { frontmatter: { draft: true } }])(
    "隐藏页或草稿不会读取正文，也不能用浏览器原文填补 %j",
    async (data) => {
      const load = vi.fn();
      getPage.mockReturnValueOnce({
        path: "fixture-hidden.mdx",
        data: { ...data, load },
      });
      const response = await post(
        { pageContext: { slug: "fixture-hidden", title: key, content: key } },
        false,
      );
      expect(response.ok).toBe(true);
      expect(getPage).toHaveBeenCalledOnce();
      expect(load).not.toHaveBeenCalled();
      expect(streamText.mock.calls[0][0].messages).toEqual([
        { role: "user", content: question.parts },
      ]);
    },
  );

  it.each(["", "%2e%2e/doc", "missing", "a//b"])(
    "无效或未收录路径不向代理与回退模型透露资料 %j",
    async (slug) => {
      request.mockResolvedValueOnce(new Response(null, { status: 503 }));
      const response = await post({
        pageContext: { slug, title: key, description: key, content: key },
      });
      expect(response.ok).toBe(true);
      const body = JSON.parse(String(request.mock.calls[0][1]?.body));
      expect(body.messages).toEqual([
        { role: "system", content: systemMessage },
        { role: "user", content: question.parts[0].text },
      ]);
      expect(streamText.mock.calls[0][0].messages).toEqual([
        { role: "user", content: question.parts },
      ]);
      expect(JSON.stringify(retrieveDocs.mock.calls)).not.toContain(key);
    },
  );

  it("代理降级后按语言读取正文，读取失败时日志均不包含私有路径或异常", async () => {
    const slug = "fixture-private-slug";
    const pageContext = { slug, locale: "en", title: key, content: key };
    getPage
      .mockReturnValueOnce(publicPage(slug, "Fixture English content", "en"))
      .mockImplementationOnce(() => {
        throw new Error(key);
      });
    request.mockRejectedValueOnce(new Error(key));
    await post({ pageContext });
    await post({ pageContext: { ...pageContext, locale: "zh" } }, false);
    expect(getPage).toHaveBeenCalledWith([slug], "en");
    expect(getPage).toHaveBeenCalledWith([slug], "zh");
    expect(getPage).toHaveBeenCalledTimes(2);
    const [english, unavailable] = streamText.mock.calls;
    expect(english[0].system).toBe(systemMessage);
    expect(english[0].messages[0].content[0].text).toContain(
      "Fixture English content",
    );
    expect(english[0].messages[0].content[0].text).toContain('"language":"en"');
    expect(unavailable[0].messages).toEqual([
      { role: "user", content: question.parts },
    ]);
    expect(JSON.stringify(streamText.mock.calls)).not.toContain(key);
    for (const method of [console.log, console.error, console.warn]) {
      const output = vi.mocked(method).mock.calls.flat().map(String).join();
      expect(output).not.toContain(slug);
      expect(output).not.toContain(key);
    }
  });

  it("Java 收到公开资料和纯文本，原始页面、系统参数与消息元数据不进入代理", async () => {
    retrieveDocs.mockResolvedValueOnce([evidence]);
    request.mockResolvedValueOnce(new Response('0:"ok"\n'));
    const result = await post({
      messages: [{ ...question, metadata: { secret: key } }],
      system: key,
      pageContext: { content: key, title: key, description: key, locale: "zh" },
    });
    expect(result.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
    expect(await result.text()).toContain("text-delta");
    const payload = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(Object.keys(payload)).toEqual(["messages"]);
    expect(payload.messages).toEqual([
      { role: "system", content: systemMessage },
      { role: "user", content: expect.stringContaining(evidence.url) },
    ]);
    expect(payload.messages[1].content).toContain(evidence.excerpt);
    expect(payload.messages[1].content.endsWith("什么是算法")).toBe(true);
    expect(JSON.stringify(payload)).not.toContain(key);
    expect(JSON.stringify(retrieveDocs.mock.calls)).not.toContain(key);
    expect(getModel).not.toHaveBeenCalled();
  });

  it("没有跨页命中时也把服务端当前页作为用户资料传给登录代理", async () => {
    request.mockResolvedValueOnce(new Response('0:"ok"\n'));
    getPage.mockReturnValueOnce(publicPage("page", "服务器正文"));
    const result = await post({
      messages: [
        { role: "user", content: "请帮我总结一下当前页面的主要内容和要点" },
      ],
      system: key,
      pageContext: { slug: "page", title: key, description: key, content: key },
    });
    expect(await result.text()).toContain("text-delta");
    const payload = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(payload.messages).toEqual([
      { role: "system", content: systemMessage },
      { role: "user", content: expect.stringContaining("服务器正文") },
    ]);
    const text = payload.messages[1].content;
    expect(text).not.toContain("<docs-reference>");
    expect(text.endsWith("请帮我总结一下当前页面的主要内容和要点")).toBe(true);
    expect(
      JSON.parse(text.split("<current-page>")[1].split("</current-page>")[0]),
    ).toMatchObject({
      title: "服务器标题",
      url: "/zh/docs/page",
      language: "zh",
      excerpt: "服务器正文",
    });
    expect(JSON.stringify(payload)).not.toContain(key);
    expect(JSON.stringify(retrieveDocs.mock.calls)).not.toContain(key);
  });

  it("代理降级复用当前页和一次检索，存档只保留原问题", async () => {
    getPage.mockReturnValueOnce(publicPage("chapter", "当前章节"));
    retrieveDocs.mockResolvedValueOnce([evidence]);
    request
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await post({
      messages: [question],
      system: "合成偏好",
      pageContext: { slug: "chapter", title: key, content: key },
    });
    expect(retrieveDocs).toHaveBeenCalledOnce();
    expect(getPage).toHaveBeenCalledOnce();
    const options = streamText.mock.calls[0][0];
    expect(options.system).toBe(systemMessage);
    expect(options.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: expect.stringContaining("合成偏好") },
          { type: "text", text: expect.stringContaining(evidence.url) },
          ...question.parts,
        ],
      },
    ]);
    const proxy = JSON.parse(String(request.mock.calls[0][1]?.body));
    const context = options.messages[0].content[1].text;
    expect(context).toContain("当前章节");
    expect(context).toContain("<current-page>");
    expect(context).toContain("<docs-reference>");
    expect(proxy.messages[1].content).toBe(context + "什么是算法");
    expect(JSON.stringify(options.messages)).not.toContain(key);
    expect(JSON.stringify(proxy)).not.toContain(key);
    await options.onFinish({ text: "简要说明" });
    const saved = JSON.parse(String(request.mock.calls[1][1]?.body));
    expect(saved).toEqual({
      chatId: expect.any(String),
      userMessage: "什么是算法",
      assistantMessage: "简要说明",
    });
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
    await post({ messages: [{ ...question, parts }] });
    expect(request).not.toHaveBeenCalled();
    expect(streamText.mock.calls[0][0].messages[0].content).toEqual([
      ...question.parts,
      {
        type: "file",
        mediaType: "image/png",
        data: "data:image/png;base64,AA==",
      },
    ]);
  });
});
