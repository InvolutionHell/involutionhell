import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateText = vi.fn(async () => ({ text: '["q1","q2","q3"]' }));
const unstableCache = vi.fn(
  (fn: (...args: unknown[]) => unknown, _keys?: string[], _opts?: object) =>
    (...args: unknown[]) =>
      fn(...args),
);

vi.mock("ai", () => ({ generateText }));
vi.mock("next/cache", () => ({ unstable_cache: unstableCache }));
vi.mock("@/lib/rate-limit", () => ({
  limitChat: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));
vi.mock("@/lib/ai/models", () => ({
  getModel: (provider: string, apiKey?: string) => ({ provider, apiKey }),
  requiresApiKey: (provider: string) => provider !== "intern",
}));
vi.mock("@/lib/ai/providers/glm", () => ({
  createGlmFlashModel: () => ({ provider: "glm" }),
}));

const { POST } = await import("@/app/api/suggestions/route");

// 公共缓存按请求建一层 unstable_cache，key 形如 suggestion-key-<...>
const usedSharedCache = () =>
  unstableCache.mock.calls.some(([, keys]) =>
    (keys as string[]).some((k) => k.startsWith("suggestion-key-")),
  );

function post(body: object) {
  return POST(
    new Request("http://localhost/api/suggestions", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
}

describe("/api/suggestions 模型选择", () => {
  beforeEach(() => vi.stubEnv("ZHIPU_API_KEY", "server-key"));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("自带 key 的 provider 用用户自己的模型，不进公共缓存（即使服务端配了 ZHIPU）", async () => {
    await post({ messages: [], provider: "openai", apiKey: "user-key" });

    expect(usedSharedCache()).toBe(false);
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { provider: "openai", apiKey: "user-key" },
      }),
    );
  });

  it("默认 intern 走公共缓存，配了 ZHIPU 时用 GLM", async () => {
    await post({ messages: [] });

    expect(usedSharedCache()).toBe(true);
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({ model: { provider: "glm" } }),
    );
  });

  it("不支持的角色和附件不会触发生成或写入缓存", async () => {
    for (const entry of [
      { role: "system", content: "fixture" },
      {
        role: "user",
        parts: [
          {
            type: "file",
            mediaType: "image/png",
            url: "https://files.invalid/example.png",
          },
        ],
      },
    ]) {
      const result = await post({ messages: [entry] });
      expect(result.status).toBe(400);
    }
    expect(generateText).not.toHaveBeenCalled();
    expect(unstableCache).not.toHaveBeenCalled();
  });

  it("包含用户原话的追问不进入公共缓存", async () => {
    await post({
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: "private-test-question" }],
        },
      ],
    });
    expect(unstableCache).not.toHaveBeenCalled();
    expect(generateText).toHaveBeenCalledOnce();
  });

  it("供应商异常和解析失败不记录或回显原始内容", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const key = "fake-private-key";
    const options = { messages: [], provider: "gemini", apiKey: key };
    generateText.mockRejectedValueOnce(new Error("Invalid API key " + key));
    const failed = await post(options);
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain(key);
    generateText.mockResolvedValueOnce({ text: key });
    const invalid = await post(options);
    expect(await invalid.json()).toEqual({ questions: [] });
    expect(log.mock.calls.flat().map(String).join()).not.toContain(key);
    expect(unstableCache).not.toHaveBeenCalled();
  });
});
