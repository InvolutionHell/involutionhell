import { streamText, convertToModelMessages } from "ai";
import {
  assistantRequest,
  readAssistantBody,
} from "@/lib/ai/assistant-request";
import { getModel, requiresApiKey } from "@/lib/ai/models";
import { buildUserContext, systemMessage } from "@/lib/ai/prompt";
import { referenceContext, retrieveDocs } from "@/lib/ai/doc-retrieval";
import { chatResponse, javaMessages } from "@/lib/ai/chat-bridge";
import { isDraftOrHidden } from "@/lib/doc-entry";
import { source } from "@/lib/source";
import { routing } from "@/i18n/routing";
import { hasLocale } from "next-intl";
import { limitChat, rateLimitResponse } from "@/lib/rate-limit";
import { resolveUserId } from "@/lib/server-auth";
import fs from "fs/promises";
import path from "path";

// 缓存解析后的 MDX 文本，减少重复的磁盘 I/O 和正则解析开销
const mdxContentCache = new Map<string, string>();

// 流式响应最长30秒
export const maxDuration = 30;

export async function POST(req: Request) {
  // 只解析一次请求。携带图片时使用更严格的限流窗口，格式错误的请求同样计入限流。
  const input = await readAssistantBody(req);
  const value = "value" in input ? input.value : null;
  const rawMessages =
    value && typeof value === "object" && "messages" in value
      ? value.messages
      : null;
  const rl = await limitChat(req, messagesHaveImage(rawMessages));
  if (!rl.success) return rateLimitResponse(rl);
  if ("response" in input) return input.response;
  const parsed = assistantRequest.safeParse(input.value);
  if (!parsed.success) {
    return Response.json({ error: "Invalid chat request" }, { status: 400 });
  }
  const body = parsed.data;
  // 在分流前兼容旧版纯文本消息。临时 ID 仅供 SDK 在本次请求内使用。
  const messages = body.messages.map((item, index) => ({
    id: item.id ?? String(index),
    role: item.role,
    parts: item.parts ?? [{ type: "text" as const, text: item.content }],
  }));
  const last = messages.at(-1);

  // 两条推理路径共用本次检索，代理失败时不重查。原始消息供历史保存，不能混入检索资料。
  let references: Promise<string> | undefined;
  const docsForTurn = () =>
    (references ??= retrieveDocs(messages, {
      slug: body.pageContext?.slug,
      locale: body.pageContext?.locale,
    }).then(referenceContext));

  // Java 流式接口只支持站点模型。自带密钥的对话直接由所选服务商处理。
  const satoken = req.headers.get("x-satoken");
  const proxyMessages =
    satoken && (body.provider ?? "intern") === "intern" && !body.apiKey
      ? javaMessages(messages)
      : null;
  if (satoken && proxyMessages?.length) {
    try {
      const backendUrl = process.env.BACKEND_URL;
      if (!backendUrl) throw new Error("BACKEND_URL is not configured.");

      const docs = await docsForTurn();
      // 仅修改代理的纯文本副本。检索资料与提问同属用户层，浏览器提供的页面和偏好不发给 Java。
      const question = proxyMessages.at(-1);
      if (docs && question?.role === "user")
        question.content = docs + question.content;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000); // 5秒超时

      // 按后端请求模型白名单构造，避免透传密钥、页面上下文等额外字段。
      let proxyRes: Response;
      try {
        proxyRes = await fetch(`${backendUrl}/openai/responses/stream`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            satoken,
          },
          body: JSON.stringify({
            messages: [
              { role: "system", content: systemMessage },
              ...proxyMessages,
            ],
          }),
          redirect: "error",
          signal: controller.signal,
        });
      } finally {
        // 无论成功还是抛出（网络错误/超时中断），都清除定时器
        clearTimeout(timeoutId);
      }

      const reply = proxyRes.ok ? chatResponse(proxyRes) : null;
      if (reply) return reply;
      await proxyRes.body?.cancel();
      console.warn("[Chat] 后端未返回可用的回复流，使用站点模型。");
    } catch {
      console.warn("[Chat Fallback Proxy] 后端暂不可用，改用站点模型。");
    }
  }
  // ====== 代理失败/匿名短路，继续往下走，启用备选方案（本地直连 AI）======

  try {
    const {
      system,
      pageContext,
      provider = "intern", // 默认使用书生模型
      apiKey,
      chatId,
    } = body;

    // 并行解析用户身份（不阻塞主流程，失败静默降级为匿名）
    const userIdPromise = resolveUserId(req);

    // 对指定Provider验证key是否存在
    if (
      requiresApiKey(provider) &&
      (typeof apiKey !== "string" || apiKey.trim() === "")
    ) {
      return Response.json(
        {
          error:
            "API key is required. Please configure your API key in the settings.",
        },
        { status: 400 },
      );
    }

    // 如果有 slug 但没有 content，尝试在服务端读取内容
    if (pageContext?.slug && !pageContext.content) {
      try {
        const slugArray = pageContext.slug.split("/");
        // 不传 locale 会固定拿到 zh 原文，/en 页的助手就读中文；非法值交给 fallback（zh）
        const locale = hasLocale(routing.locales, pageContext.locale)
          ? pageContext.locale
          : undefined;
        const page = source.getPage(slugArray, locale);

        if (page && !isDraftOrHidden(page)) {
          const cachedContent = mdxContentCache.get(page.path);

          // 在生产环境下使用缓存，开发环境下不使用以支持文档热更新
          if (cachedContent) {
            pageContext.content = cachedContent;
          } else {
            const fullFilePath = path.join(
              process.cwd(),
              // 2026-05 i18n 改造：mdx 内容从 app/docs 迁到 content/docs
              "content/docs",
              page.path,
            );
            const rawContent = await fs.readFile(fullFilePath, "utf-8");
            const content = extractTextFromMDX(rawContent);

            mdxContentCache.set(page.path, content);
            pageContext.content = content;
          }
        }
      } catch {
        console.warn("文档正文加载失败，使用现有上下文继续对话。");
      }
    }

    // 参考资料只附在本次用户提问前，保留图片及多轮消息顺序，历史只读原始提问。
    const modelInput = messages.slice();
    if (last?.role === "user" && last.parts.length) {
      const context = [
        buildUserContext(system, pageContext) ?? "",
        await docsForTurn(),
      ]
        .filter(Boolean)
        .map((text) => ({ type: "text" as const, text }));
      modelInput[modelInput.length - 1] = {
        ...last,
        parts: [...context, ...last.parts],
      };
    }

    // 根据Provider获取 AI 模型实例
    const model = getModel(
      provider,
      provider === "intern" ? undefined : apiKey,
    );

    const effectiveChatId = chatId || crypto.randomUUID();

    // 生成流式响应
    const result = streamText({
      model: model,
      system: systemMessage,
      messages: await convertToModelMessages(modelInput),
      // 第三方错误可能包含请求头、提示词或密钥，不使用 SDK 的默认错误日志。
      onError: () => console.error("生成对话回复失败。"),
      onFinish: async ({ text }) => {
        // 2026-04-17 起对话历史改由后端 /api/chat/sessions/save 统一持久化（事务保证
        // Chat + Message 一起落库）。原本 prisma 直连 Neon 的方案在 Neon → 自建 PG
        // 切换后会产生前后端双写不同库的脏数据，所以整条路径下掉。
        try {
          const backendUrl = process.env.BACKEND_URL;
          if (!backendUrl) {
            console.warn(
              "[Chat History] BACKEND_URL 未配置，跳过持久化（不阻塞流式返回）",
            );
            return;
          }

          const userContent =
            last?.role === "user"
              ? last.parts
                  .filter((part) => part.type === "text")
                  .map((part) => part.text)
                  .join("\n")
              : "";

          // 后端用 sa-token 从 header 取 userId 关联会话；匿名请求不带 satoken
          // 时后端自动把 userId 置 NULL，行为与原 prisma.chat.upsert 一致。
          // 静默 await 用户解析（原代码 await userIdPromise，这里保持阻塞等待
          // 以确保后端鉴权不会错用过期数据；失败已在 resolveUserId 内降级）。
          await userIdPromise;

          const resp = await fetch(`${backendUrl}/api/chat/sessions/save`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(satoken ? { satoken } : {}),
            },
            redirect: "error",
            body: JSON.stringify({
              chatId: effectiveChatId,
              userMessage: userContent,
              assistantMessage: text,
            }),
          });
          if (!resp.ok) {
            console.warn(
              `[Chat History] backend save returned ${resp.status}, history may be lost`,
            );
          }
        } catch {
          console.error("保存对话历史失败。");
        }
      },
    });

    return result.toUIMessageStreamResponse({
      onError: () => "Failed to process chat request",
    });
  } catch (error) {
    console.error("处理对话请求失败。");

    // 处理特定模型创建错误
    if (error instanceof Error && error.message.includes("API key")) {
      return Response.json({ error: "Invalid API key" }, { status: 400 });
    }

    // 识别上游（智谱 GLM）限流/欠费/鉴权错误，给出结构化 code 让前端友好提示。
    // 智谱业务码参考：
    //   1302 - 接口请求并发超额（与 HTTP 429 对应）
    //   1113 - 账户余额不足 / 免费额度耗尽
    //   1001/1002/1003 - 鉴权失败
    const mapped = mapUpstreamError(error);
    if (mapped) {
      return Response.json(
        { error: mapped.message, code: mapped.code },
        { status: mapped.status },
      );
    }

    return Response.json(
      { error: "Failed to process chat request" },
      { status: 500 },
    );
  }
}

/**
 * 判断一组 UIMessage 里是否含图片 part。支持 AI SDK v5 的多种图片表达：
 * `type === "image"` / `type === "image_url"` / `type === "file"` 且 mediaType 起头 image。
 * 任何异常结构都当作无图，宁可放过也不误杀。
 */
function messagesHaveImage(messages: unknown): boolean {
  if (!Array.isArray(messages)) return false;
  return messages.some((msg) => {
    if (!msg || typeof msg !== "object") return false;
    const parts = (msg as { parts?: unknown }).parts;
    if (!Array.isArray(parts)) return false;
    return parts.some((part) => {
      if (!part || typeof part !== "object") return false;
      const type = (part as { type?: unknown }).type;
      if (type === "image" || type === "image_url") return true;
      if (type === "file") {
        const mediaType = (part as { mediaType?: unknown }).mediaType;
        return typeof mediaType === "string" && mediaType.startsWith("image/");
      }
      return false;
    });
  });
}

interface MappedUpstreamError {
  status: number;
  code: "rate_limited" | "quota_exhausted" | "upstream_auth" | "upstream_down";
  message: string;
}

function mapUpstreamError(err: unknown): MappedUpstreamError | null {
  if (!err) return null;

  // 仅使用 message / response payload，**不要拼 stack** —— stack 里带行号
  // 形如 `:429:` / `:1302:` 会误匹配业务码正则（Copilot CR #5）。
  // JSON.stringify 对循环引用会抛错，用 try/catch 兜底（Copilot CR #6）。
  let raw: string;
  if (err instanceof Error) {
    raw = err.message;
  } else if (typeof err === "string") {
    raw = err;
  } else {
    try {
      raw = JSON.stringify(err);
    } catch {
      raw = String(err);
    }
  }

  // 业务码正则：全部用 `[^\s]{0,N}?` 代替 `.*`，限死回溯深度避免 ReDoS
  // （CodeQL polynomial regex 告警）。关键词语义够短，10~20 字符窗口足够。
  const hasStatus429 = /\b429\b|rate[-_ ]?limit|too many requests/i.test(raw);
  const has1302 = /\b1302\b|并发超额|速率限制|控制请求频率/.test(raw);
  const has1113 =
    /\b1113\b|余额不足|额度[^\s]{0,10}?耗尽|quota[^\s]{0,10}?exhaust/i.test(
      raw,
    );
  const hasAuth =
    /\b1001\b|\b1002\b|\b1003\b|\b401\b|unauthorized|invalid[^\s]{0,10}?api[^\s]{0,10}?key/i.test(
      raw,
    );

  if (has1302 || hasStatus429) {
    return {
      status: 429,
      code: "rate_limited",
      message: "AI 服务被挤爆了，排队中，请 30 秒后再试。(上游并发限流)",
    };
  }
  if (has1113) {
    return {
      status: 503,
      code: "quota_exhausted",
      message:
        "免费模型今日额度已用完，请明天再来，或在设置里切到你自己的 OpenAI/Gemini。",
    };
  }
  if (hasAuth) {
    return {
      status: 502,
      code: "upstream_auth",
      message:
        "AI 服务密钥配置异常，站点管理员已收到通知。请稍后重试或切换到自有 API Key。",
    };
  }
  return null;
}

// 提取纯文本内容，过滤掉 MDX 语法
function extractTextFromMDX(content: string): string {
  let text = content
    .replace(/^---[\s\S]*?---/m, "") // 移除头部元数据 (frontmatter)
    .replace(/```[\s\S]*?```/g, "") // 移除代码块
    .replace(/`([^`]+)`/g, "$1"); // 移除内联代码符号，保留内容

  // 递归移除 HTML/MDX 标签，防止嵌套标签清理不干净
  let prevText;
  do {
    prevText = text;
    text = text.replace(/<[^>]+>/g, "");
  } while (text !== prevText);

  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1") // 移除粗体符号，保留文字
    .replace(/\*([^*]+)\*/g, "$1") // 移除斜体符号，保留文字
    .replace(/#{1,6}\s+/g, "") // 移除标题符号 (#)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // 移除链接语法，仅保留链接文本
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1") // 移除图片语法，保留 alt 文本
    .replace(/[#*`()[!\]!]/g, "") // 移除剩余的常用 Markdown 符号
    .replace(/\n{2,}/g, "\n") // 规范化换行，将多余的空行合并
    .trim();
}
