import { getSessionMarker } from "@/lib/browser-session";

export const LEGACY_ASSISTANT_KEY = "assistant-settings-storage";

// 旧版标签页收到删除事件会写回空配置，跳过这个回写，避免两个版本反复同步。
const oldEmptySettings = JSON.stringify({
  provider: "intern",
  openaiApiKey: "",
  geminiApiKey: "",
  saveToLocalStorage: false,
});

export function clearLegacyAssistantSettings(updatedValue?: string) {
  if (updatedValue === oldEmptySettings) return;
  try {
    // 无需读取、解析或恢复旧密钥。浏览器重新允许访问存储后再重试。
    window.localStorage.removeItem(LEGACY_ASSISTANT_KEY);
  } catch {
    // 禁用存储时仍可使用仅驻留内存的助手。
  }
}

type AssistantEndpoint = "/api/chat" | "/api/suggestions" | "/analytics/events";

export async function fetchAssistant(
  endpoint: AssistantEndpoint,
  marker: string | null,
  init?: RequestInit,
) {
  // 另一个标签页换号后，storage 事件可能晚于用户点击。不得把旧页面的对话或密钥带到新会话。
  if (marker !== getSessionMarker())
    throw new Error("会话已变更，请重新打开助手。");
  const headers = new Headers(init?.headers);
  // 埋点由 Java 直接处理，聊天和建议由站点接口处理。只保留当前接口所需的标记。
  headers.delete("satoken");
  headers.delete("x-satoken");
  if (marker)
    headers.set(
      endpoint === "/analytics/events" ? "satoken" : "x-satoken",
      marker,
    );
  return fetch(endpoint, {
    ...init,
    headers,
    credentials: marker ? "same-origin" : "omit",
    redirect: "error",
    cache: "no-store",
  });
}
