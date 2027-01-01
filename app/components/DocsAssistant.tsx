"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";

import {
  AssistantRuntimeProvider,
  type AssistantRuntime,
} from "@assistant-ui/react";
import { useAISDKRuntime } from "@assistant-ui/react-ai-sdk";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, generateId } from "ai";
import { useAuth } from "@/lib/use-auth";
import {
  AssistantInputError,
  chatPayload,
  suggestionMessages,
} from "@/lib/ai/assistant-messages";
import { fetchAssistant } from "@/lib/assistant-session";
import { AssistantModal } from "@/app/components/assistant-ui/assistant-modal";
import {
  AssistantSettingsProvider,
  useAssistantSettings,
} from "@/app/hooks/useAssistantSettings";

interface PageContext {
  title?: string;
  description?: string;
  slug?: string;
  locale?: string;
}

export interface WelcomeSuggestion {
  title: string;
  label: string;
  action: string;
}

interface DocsAssistantProps {
  pageContext: PageContext;
}

export function DocsAssistant({ pageContext }: DocsAssistantProps) {
  const { status, sessionMarker } = useAuth();
  if (status === "loading") return null;

  // 切换账号、登录状态或文档时卸载整个助手，清除本页密钥、请求状态及对话。
  return (
    <AssistantSettingsProvider
      key={JSON.stringify([
        sessionMarker,
        pageContext.locale,
        pageContext.slug,
      ])}
    >
      <DocsAssistantInner pageContext={pageContext} />
    </AssistantSettingsProvider>
  );
}

function DocsAssistantInner({ pageContext }: DocsAssistantProps) {
  const { sessionMarker } = useAuth();
  const { provider, apiKey, revision } = useAssistantSettings();
  const [chatId] = useState(() => `chat-${generateId()}`);
  const chatRuntimeId = `${chatId}:${revision}`;

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: {
          pageContext,
          provider,
          apiKey: provider === "intern" ? undefined : apiKey,
          chatId,
        },
        prepareSendMessagesRequest: ({
          body,
          messages,
          id,
          trigger,
          messageId,
        }) => {
          const payload = chatPayload(messages, {
            ...body,
            id,
            trigger,
            messageId,
          });
          if (!payload)
            throw new AssistantInputError(
              pageContext.locale === "en"
                ? "Edit this message to remove unsupported or oversized attachments, then retry."
                : "请编辑这条消息，移除格式不支持或过大的附件后重试。",
            );
          return { body: payload };
        },
        fetch: (_url, init) => fetchAssistant("/api/chat", sessionMarker, init),
      }),
    [pageContext, provider, apiKey, chatId, sessionMarker],
  );

  const [suggestions, setSuggestions] = useState<string[]>([]);
  // 仅标志后台是否正在获取建议（用于逻辑判断）
  const [isFetchingSuggestions, setIsFetchingSuggestions] = useState(false);
  // 控制 UI 上是否显示“正在思考...”加载状态（只有主回答结束后，由于建议还在获取，才显示骨架屏）
  const [showSuggestionsLoader, setShowSuggestionsLoader] = useState(false);
  // 缓存获取好的建议，等待主回答结束后才推给 Thread 渲染
  const [pendingSuggestions, setPendingSuggestions] = useState<string[]>([]);

  // 欢迎页建议相关的 state
  const [welcomeSuggestions, setWelcomeSuggestions] = useState<
    WelcomeSuggestion[]
  >([]);
  const [isLoadingWelcome, setIsLoadingWelcome] = useState(false);
  const fetchedWelcomeRef = useRef(false);

  // 只上报页面路径，排除搜索参数及登录回调片段。
  const logAnalyticsEvent = useCallback(
    async (eventType: string, count?: number) => {
      try {
        await fetchAssistant("/analytics/events", sessionMarker, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventType,
            eventData: {
              count,
              chatId,
              url: window.location.origin + window.location.pathname,
              provider,
            },
          }),
        });
      } catch {
        // 上报失败不影响对话。
      }
    },
    [chatId, provider, sessionMarker],
  );

  // 组件挂载时上报打开事件
  useEffect(() => {
    logAnalyticsEvent("assistant_opened");
  }, [logAnalyticsEvent]);

  const chat = useChat({
    // ai-sdk/react 的 useChat 只在 id 改变时重建内部 Chat 实例；
    // transport/body 变化不会自动生效。这里用 runtime id 触发重建，
    // 同时保留 body.chatId 作为后端持久化会话 id。
    id: chatRuntimeId,
    transport,
    onFinish: () => {
      // 聊天流式传输完成后（onFinish），记录一次查询行为
      if (window.umami) {
        window.umami.track("ai_assistant_query");
      }
      logAnalyticsEvent("message_completed");
    },
  });

  const {
    error: chatError,
    status: chatStatus,
    messages,
    clearError: clearChatError,
    // 其他需要的属性...
  } = chat;

  // 初次加载欢迎建议的 Effect
  useEffect(() => {
    // 只有在没消息、且还没尝试获取过时才去拉取
    if (messages.length === 0 && !fetchedWelcomeRef.current) {
      fetchedWelcomeRef.current = true;
      setIsLoadingWelcome(true);

      (async () => {
        try {
          const response = await fetchAssistant(
            "/api/suggestions",
            sessionMarker,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                messages: [],
                pageContext,
                provider: "intern",
              }),
            },
          );

          if (response.ok) {
            const data = await response.json();
            if (data && Array.isArray(data.questions)) {
              // 这里的 questions 实际上在欢迎时是个对象数组
              setWelcomeSuggestions(data.questions);
            }
          }
        } catch {
          // 建议不可用时保留主对话，不输出可能包含用户输入的第三方异常。
        } finally {
          setIsLoadingWelcome(false);
        }
      })();
    }
  }, [messages.length, pageContext, sessionMarker]);

  // 跟踪上一次的状态，用于检测对话结束
  const prevStatusRef = useRef(chatStatus);

  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    // 只有附件、没有文字时可以提前结束，避免状态更新再次触发同一轮预取。
    prevStatusRef.current = chatStatus;

    // 当用户发送新消息时（状态从非提交/流式跳转为提交/流式状态）
    const isNewRequest =
      (chatStatus === "submitted" || chatStatus === "streaming") &&
      prevStatus !== "submitted" &&
      prevStatus !== "streaming";

    if (isNewRequest) {
      // 对话开始，清空旧建议，准备在后台预先获取新建议并行处理
      setSuggestions([]);
      setPendingSuggestions([]);
      setIsFetchingSuggestions(true);
      setShowSuggestionsLoader(false);

      const currentMessages = suggestionMessages(messages);
      if (!currentMessages.length) {
        setIsFetchingSuggestions(false);
        return;
      }

      (async () => {
        try {
          const response = await fetchAssistant(
            "/api/suggestions",
            sessionMarker,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                messages: currentMessages,
                pageContext,
                provider,
                apiKey: provider === "intern" ? undefined : apiKey,
              }),
            },
          );

          if (response.ok) {
            const data = await response.json();
            if (data && Array.isArray(data.questions)) {
              setPendingSuggestions(data.questions);
              logAnalyticsEvent("suggestions_generated", data.questions.length);
            }
          }
        } catch {
          // 建议不可用时保留主对话，不输出可能包含用户输入的第三方异常。
        } finally {
          setIsFetchingSuggestions(false);
        }
      })();
    }

    // 监控 AI 主流程是否结束：当从 'streaming' 变为 'submitted' / 结束状态时
    const isChatFinished =
      prevStatus === "streaming" &&
      chatStatus !== "streaming" &&
      chatStatus !== "submitted";

    if (isChatFinished) {
      // 如果到主回答结束时，后台的预取建议还在进行，就开始在UI显示“正在思考”
      if (isFetchingSuggestions) {
        setShowSuggestionsLoader(true);
      } else {
        // 如果当时预取就已经完成了，则直接显示收集好的预取建议
        setSuggestions(pendingSuggestions);
        setShowSuggestionsLoader(false);
      }
    }
  }, [
    chatStatus,
    messages,
    pageContext,
    provider,
    apiKey,
    sessionMarker,
    isFetchingSuggestions,
    pendingSuggestions,
    logAnalyticsEvent,
  ]);

  // 当建议获取状态或 pending 数据改变，且主回答已经不是打字状态时，更新 UI
  useEffect(() => {
    // 假设非正在打字且非提交中，即为主回复闲置状态
    const isIdle = chatStatus !== "streaming" && chatStatus !== "submitted";

    // 如果后台刚刚完成了预取，并且主回复已经闲置，而且存在建议可以展示
    if (!isFetchingSuggestions && isIdle && pendingSuggestions.length > 0) {
      // 检查当前建议是否为空且 pending 建议非空，来避免多次重复触发渲染
      setSuggestions((prev) => {
        if (prev.length === 0) {
          return pendingSuggestions;
        }
        return prev;
      });
      setShowSuggestionsLoader(false);
    }
  }, [isFetchingSuggestions, pendingSuggestions, chatStatus]);

  // 当对话状态重置或开始时清空建议
  useEffect(() => {
    if (chatStatus === "streaming" || chatStatus === "submitted") {
      setSuggestions([]);
      setShowSuggestionsLoader(false);
    }
  }, [chatStatus]);

  // 当 Provider 更改时清除之前的错误
  useEffect(() => {
    clearChatError();
  }, [provider, apiKey, clearChatError]);

  // 当对话状态重置时也清除错误
  useEffect(() => {
    if (chatStatus === "submitted" || chatStatus === "streaming") {
      clearChatError();
    }
  }, [chatStatus, clearChatError]);

  const assistantError =
    chatError && chatStatus !== "submitted" && chatStatus !== "streaming"
      ? deriveAssistantError(chatError, provider)
      : null;

  const handleClearError = useCallback(() => {
    clearChatError();
  }, [clearChatError]);

  // @assistant-ui/react-ai-sdk 与 @assistant-ui/react 内部 AssistantRuntime 类型因版本分叉而不兼容，运行时行为一致
  const runtime = useAISDKRuntime(chat) as unknown as AssistantRuntime;

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <AssistantModal
        errorMessage={assistantError?.message}
        showSettingsAction={assistantError?.showSettingsCTA ?? false}
        onClearError={assistantError ? handleClearError : undefined}
        suggestions={suggestions}
        isLoadingSuggestions={showSuggestionsLoader}
        welcomeSuggestions={welcomeSuggestions}
        isLoadingWelcome={isLoadingWelcome}
      />
    </AssistantRuntimeProvider>
  );
}

interface AssistantErrorState {
  message: string;
  showSettingsCTA: boolean;
}

type AssistantProvider = "openai" | "gemini" | "intern";

type AssistantErrorData = {
  error?: string;
};

type AssistantErrorPayload = {
  message?: string;
  statusCode?: number;
  responseBody?: string;
  data?: AssistantErrorData;
};

type AssistantErrorInput =
  | AssistantErrorPayload
  | Error
  | string
  | null
  | undefined;

function deriveAssistantError(
  err: AssistantErrorInput,
  provider: AssistantProvider,
): AssistantErrorState {
  const providerLabel =
    provider === "gemini"
      ? "Google Gemini"
      : provider === "intern"
        ? "Intern-AI"
        : "OpenAI";
  const fallback: AssistantErrorState = {
    message:
      "The assistant couldn't complete that request. Please try again later.",
    showSettingsCTA: false,
  };

  if (!err) {
    return fallback;
  }

  if (err instanceof AssistantInputError)
    return { message: err.message, showSettingsCTA: false };
  const maybeError = coerceAssistantErrorPayload(err);

  let message = "";

  if (
    typeof maybeError.message === "string" &&
    maybeError.message.trim().length > 0
  ) {
    message = maybeError.message.trim();
  }

  if (
    typeof maybeError.responseBody === "string" &&
    maybeError.responseBody.trim().length > 0
  ) {
    const extracted = extractErrorFromResponseBody(maybeError.responseBody);
    if (extracted) {
      message = extracted;
    }
  }

  if (!message && maybeError.data?.error) {
    message = maybeError.data.error.trim();
  }

  const statusCode =
    typeof maybeError.statusCode === "number"
      ? maybeError.statusCode
      : undefined;
  const normalized = message.toLowerCase();

  let showSettingsCTA = false;

  // 对于书生，不要显示 API 密钥相关的错误
  if (
    provider !== "intern" &&
    (statusCode === 400 ||
      statusCode === 401 ||
      statusCode === 403 ||
      normalized.includes("api key") ||
      normalized.includes("apikey") ||
      normalized.includes("missing key") ||
      normalized.includes("unauthorized"))
  ) {
    showSettingsCTA = true;
  }

  let friendlyMessage =
    provider === "intern" && message ? message : fallback.message;

  if (showSettingsCTA) {
    friendlyMessage = `The ${providerLabel} API key looks incorrect. Update it in settings and try again.`;
  } else if (statusCode === 429) {
    // 优先用服务端返回的中文友好提示（rate_limited / quota_exhausted），
    // 只在服务端没给消息时才兜底到默认英文文案
    friendlyMessage =
      provider === "intern" && message
        ? message
        : "请求太频繁，请稍等片刻再试。";
  } else if (statusCode && statusCode >= 500) {
    friendlyMessage =
      message && message.length > 0
        ? message
        : "AI 服务暂时不可用，请稍后再试。";
  }

  return {
    message: friendlyMessage,
    showSettingsCTA,
  };
}

function coerceAssistantErrorPayload(
  err: AssistantErrorInput,
): AssistantErrorPayload {
  if (!err) {
    return {};
  }
  if (typeof err === "string") {
    return { message: err };
  }
  if (err instanceof Error) {
    return { message: err.message };
  }
  return err;
}

function extractErrorFromResponseBody(body: string): string | undefined {
  const trimmed = body.trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(trimmed) as string | AssistantErrorData;
    if (typeof parsed === "string") {
      return parsed.trim();
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.error === "string"
    ) {
      return parsed.error.trim();
    }
  } catch {
    // 忽略 JSON 解析问题，回退到原始正文文本。
  }

  return trimmed;
}
