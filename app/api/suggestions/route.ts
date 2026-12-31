import { generateText } from "ai";
import { unstable_cache } from "next/cache";
import { getModel, requiresApiKey } from "@/lib/ai/models";
import { createGlmFlashModel } from "@/lib/ai/providers/glm";
import { limitChat, rateLimitResponse } from "@/lib/rate-limit";
import {
  assistantRequest,
  readAssistantBody,
} from "@/lib/ai/assistant-request";
import { parseSuggestionJson } from "@/lib/ai/parse-suggestions";

// 允许流式响应最长30秒
export const maxDuration = 30;

export async function POST(req: Request) {
  // Rate limit：suggestions 也打 LLM，共用同一 IP 额度池
  const rl = await limitChat(req, false);
  if (!rl.success) return rateLimitResponse(rl);

  const input = await readAssistantBody(req);
  if ("response" in input) return input.response;
  const parsed = assistantRequest.safeParse(input.value);
  if (!parsed.success)
    return Response.json(
      { error: "Invalid suggestions request" },
      { status: 400 },
    );
  try {
    const { messages, pageContext, provider = "intern", apiKey } = parsed.data;

    // 如果需要，验证 API 密钥
    if (
      requiresApiKey(provider) &&
      (typeof apiKey !== "string" || apiKey.trim() === "")
    ) {
      return Response.json(
        { error: "需要 API 密钥 (API key is required)" },
        { status: 400 },
      );
    }

    // 模型选择策略：
    // - 若用户选了自己的 Provider（openai/gemini），用用户的模型
    // - 否则（默认 intern）优先用 GLM-4-Flash（免费且快速），若 ZHIPU_API_KEY 未配置则回退到 intern
    let model;
    if (provider !== "intern") {
      // 用户自选模型（openai / gemini）
      model = getModel(provider, apiKey);
    } else if (process.env.ZHIPU_API_KEY) {
      // 默认使用智谱 GLM-4-Flash（免费轻量）
      model = createGlmFlashModel();
    } else {
      // 兜底：仍使用 intern
      model = getModel("intern");
    }

    const isWelcomeRequest = messages.length === 0;

    let prompt = "";
    if (isWelcomeRequest) {
      // 欢迎页面的初始动态建议
      const contextInfo = [
        pageContext?.title ? `标题: ${pageContext.title}` : "",
        pageContext?.description ? `描述: ${pageContext.description}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      prompt = `请根据以下当前页面的上下文信息，生成4个引导新手用户提问的建议框内容。\n\n上下文:\n${contextInfo || "未知页面"}\n\n只返回纯JSON数组，包含4个对象，格式如：\n[{"title":"总结本文","label":"内容要点","action":"请帮我总结一下文章主要内容"}]\n其中title简短明确，label为右上角浅色标签，action为点击后自动发送的提问语句。`;
    } else {
      // 普通的跟进提问建议
      // 只取最后一条用户消息，减少 token 消耗
      const lastUserMsg = messages
        .filter((m) => m.role === "user")
        .slice(-1)[0];
      const lastText = lastUserMsg?.parts
        ? lastUserMsg.parts
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join(" ")
        : (lastUserMsg?.content ?? "");

      // 语言检测：简单判断是否包含中文字符
      const isChinese = /[\u4e00-\u9fa5]/.test(lastText);

      prompt = isChinese
        ? `用户问："${lastText}"。给出3个简短中文追问（每个不超过15字），直接返回JSON数组，例如：["问题1","问题2","问题3"]`
        : `User asked: "${lastText}". Suggest 3 short follow-up questions (max 10 words each). Return a JSON array only, e.g. ["Q1","Q2","Q3"]`;
    }

    // 仅缓存站点模型的公共欢迎语。用户输入、私有密钥和个性化追问不进入共享缓存。
    const generate = async () =>
      (await generateText({ model, prompt, maxOutputTokens: 512 })).text;
    let text: string;
    if (provider === "intern" && isWelcomeRequest) {
      const modelId = process.env.ZHIPU_API_KEY ? "glm" : "intern";
      const cached = unstable_cache(
        generate,
        [
          `suggestion-key-welcome-${pageContext?.slug || "default"}`,
          modelId,
          prompt,
        ],
        { revalidate: 3600 * 24, tags: ["suggestions"] },
      );
      text = await cached();
    } else {
      text = await generate();
    }

    let questions: unknown[] = [];
    try {
      questions = parseSuggestionJson(text);
    } catch {
      if (isWelcomeRequest) {
        return Response.json({ questions: [] });
      } else {
        // 如果解析失败，尝试通过正则提取引号中的内容（兼容中英文引号）
        const fallbackMatches = text.match(/(?:["“])([^"”]+)(?:["”])/g);
        if (fallbackMatches && fallbackMatches.length > 0) {
          questions = fallbackMatches
            .map((m) => m.replace(/["“”]/g, "").trim())
            .filter((line) => line.length > 0);
        } else {
          // 如果连引号都没有，尝试按行分割兜底
          questions = text
            .split("\n")
            .map((line) =>
              line
                .replace(/^\d+\.\s*/, "")
                .replace(/[`"“”]/g, "")
                .trim(),
            )
            .filter(
              (line) =>
                line.length > 0 &&
                !line.startsWith("json") &&
                !line.startsWith("[") &&
                !line.startsWith("]"),
            );
        }
      }
    }

    // 确保返回的是数组
    if (!Array.isArray(questions)) {
      questions = [];
    }

    // 对于跟进建议最多返回 3 个，对于欢迎建议最多返回 4 个
    const maxCount = isWelcomeRequest ? 4 : 3;
    return Response.json({ questions: questions.slice(0, maxCount) });
  } catch {
    console.error("生成建议失败。");
    return Response.json(
      { error: "无法生成建议 (Failed to generate suggestions)" },
      { status: 500 },
    );
  }
}
