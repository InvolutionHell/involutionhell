"use client";

import { createContext, useContext, useReducer, type ReactNode } from "react";

type Provider = "openai" | "gemini" | "intern";
interface AssistantSettingsState {
  provider: Provider;
  apiKey: string;
  revision: number;
}

type SettingsUpdate = { provider: Provider } | { apiKey: string };

// 密钥仅在当前助手实例中存活。切换服务商时丢弃旧值，版本号用于重建聊天连接。
export function updateAssistantSettings(
  state: AssistantSettingsState,
  update: SettingsUpdate,
): AssistantSettingsState {
  if ("provider" in update) {
    if (update.provider === state.provider) return state;
    return {
      provider: update.provider,
      apiKey: "",
      revision: state.revision + 1,
    };
  }
  if (state.provider === "intern" || state.apiKey === update.apiKey)
    return state;
  return { ...state, apiKey: update.apiKey, revision: state.revision + 1 };
}

interface AssistantSettingsContextValue extends AssistantSettingsState {
  setProvider: (provider: Provider) => void;
  setApiKey: (apiKey: string) => void;
}

const AssistantSettingsContext = createContext<
  AssistantSettingsContextValue | undefined
>(undefined);

export function AssistantSettingsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [settings, dispatch] = useReducer(updateAssistantSettings, {
    provider: "intern",
    apiKey: "",
    revision: 0,
  });
  return (
    <AssistantSettingsContext.Provider
      value={{
        ...settings,
        setProvider: (provider) => dispatch({ provider }),
        setApiKey: (apiKey) => dispatch({ apiKey }),
      }}
    >
      {children}
    </AssistantSettingsContext.Provider>
  );
}

export function useAssistantSettings() {
  const context = useContext(AssistantSettingsContext);
  if (!context)
    throw new Error(
      "请在 AssistantSettingsProvider 内使用 useAssistantSettings",
    );
  return context;
}
