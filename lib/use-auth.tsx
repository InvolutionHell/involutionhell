"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocale } from "next-intl";
import {
  endBrowserSession,
  exchangeSession,
  getSessionMarker,
  loadBrowserSession,
  SESSION_MARKER_KEY,
} from "@/lib/browser-session";
import {
  clearLegacyAssistantSettings,
  LEGACY_ASSISTANT_KEY,
} from "@/lib/assistant-session";
import { authorizePath, takePending } from "@/lib/sso";

// 对应后端 UserView DTO 的 TypeScript 类型
// 字段与 involutionhell-backend/.../dto/UserView.java 保持一致
export interface UserView {
  id: number;
  username: string; // 系统用户名，GitHub 登录格式为 github_<uuid>
  displayName: string; // 展示名，来自 GitHub 昵称
  enabled: boolean;
  roles: string[];
  permissions: string[];
  avatarUrl: string | null; // GitHub 头像 URL
  email: string | null; // GitHub 邮箱
  githubId: number | null; // GitHub 数字用户 ID
}

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

interface AuthContextValue {
  user: UserView | null;
  status: AuthStatus;
  sessionMarker: string | null;
  matchesSession: (userId: number, marker: string) => boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  status: "loading",
  sessionMarker: null,
  matchesSession: () => false,
  logout: async () => {},
});

const LOGIN_NONCE_KEY = "ih:login:nonce";

// #token 只认本标签页自己发起的登录：否则任何人发一个 /#token=<自己的 token> 链接，
// 就能把受害者静默登进攻击者账号，再诱导其在设置页把自己的第三方身份绑过去。
// 所有跳 /oauth/render/* 或带 #token 回站的地方，都要先 arm 并把返回值作为 n 带上；
// 后端把 /oauth/render 收到的 n 原样回传到 #token=…&n=…。
// 返回 base64url(16 字节随机数)，22 字符，满足后端的 ^[A-Za-z0-9_-]{16,64}$。
export function armLoginNonce(storage: Storage): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  storage.setItem(LOGIN_NONCE_KEY, nonce);
  return nonce;
}

// 不论结果都会消费掉已存的 nonce；只有与回传的 n 完全一致才返回 true
export function takeLoginNonce(
  storage: Storage,
  echoed: string | null,
): boolean {
  const stored = storage.getItem(LOGIN_NONCE_KEY);
  storage.removeItem(LOGIN_NONCE_KEY);
  return !!stored && echoed === stored;
}

type VerifiedSession = { user: UserView; marker: string };
type SessionState = VerifiedSession | null | undefined;

// 同一标签页只采用最后一次校验的结果。undefined 表示正在校验，旧账户的组件应立即卸载。
export function observeBrowserSession(
  locale: string,
  publish: (session: SessionState) => void,
) {
  let generation = 0;
  let stopped = false;
  let pendingRetry: ReturnType<typeof setTimeout> | undefined;
  const loginError = () =>
    window.location.replace(`/${locale}/login?error=oauth_state`);

  async function refresh(oauthToken?: string, retry = true) {
    clearTimeout(pendingRetry);
    const current = ++generation;
    const initialMarker = getSessionMarker();
    let session: VerifiedSession | null;
    try {
      session = oauthToken
        ? await exchangeSession(oauthToken)
        : await loadBrowserSession();
    } catch {
      if (stopped || current !== generation) return;
      // 服务暂时不可用时保留已有标记，禁止使用未验证身份。
      if (
        !oauthToken &&
        retry &&
        initialMarker &&
        initialMarker === getSessionMarker()
      ) {
        // 只重试一次已知会话，不重复交换一次性登录回调。
        pendingRetry = setTimeout(() => {
          if (
            !stopped &&
            generation === current &&
            getSessionMarker() === initialMarker
          )
            void refresh(undefined, false);
        }, 1000);
        return;
      }
      publish(null);
      if (oauthToken) loginError();
      return;
    }
    if (stopped || current !== generation) return;
    if (!session || session.marker !== getSessionMarker()) {
      publish(null);
      return;
    }
    publish(session);
    try {
      const pending = takePending(window.sessionStorage);
      if (pending) window.location.replace(authorizePath(pending));
    } catch {
      // 禁用临时存储时无法续接 SSO，不影响已验证的登录。
    }
  }

  function start() {
    if (stopped) return;
    clearLegacyAssistantSettings();
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get("token");
    if (!token) {
      void refresh();
      return;
    }

    // 先从地址栏移除凭据，即使浏览器禁用存储或交换失败也不留在历史记录中。
    const nonce = params.get("n");
    params.delete("token");
    params.delete("n");
    const rest = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname +
        window.location.search +
        (rest ? "#" + rest : ""),
    );
    try {
      if (takeLoginNonce(window.sessionStorage, nonce)) {
        void refresh(token);
        return;
      }
    } catch {
      // 无法验证本标签页发起的登录时拒绝交换。
    }
    loginError();
  }

  function revalidate() {
    publish(undefined);
    void refresh();
  }

  function onStorage(event: StorageEvent) {
    if (event.key === SESSION_MARKER_KEY || event.key === null) revalidate();
    if (event.key === LEGACY_ASSISTANT_KEY && event.newValue) {
      clearLegacyAssistantSettings(event.newValue);
    }
  }
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) {
      clearLegacyAssistantSettings();
      revalidate();
    }
  }

  // 严格模式会先挂载、清理再挂载。只允许真正存活的实例消费一次性登录凭据。
  queueMicrotask(start);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);

  return {
    stop() {
      stopped = true;
      clearTimeout(pendingRetry);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    },
    async logout(session: VerifiedSession) {
      if (stopped || session.marker !== getSessionMarker()) return;
      const current = ++generation;
      publish(undefined);
      clearLegacyAssistantSettings();
      try {
        await endBrowserSession(session.marker);
        if (!stopped && current === generation) publish(null);
      } catch {
        if (stopped || current !== generation) return;
        if (getSessionMarker() !== session.marker) {
          revalidate();
          return;
        }
        publish(session);
        window.alert(
          locale === "zh"
            ? "退出登录失败，请重试。"
            : "Sign out failed. Please try again.",
        );
      }
    },
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<SessionState>(undefined);
  const observer = useRef<ReturnType<typeof observeBrowserSession> | null>(
    null,
  );
  const locale = useLocale();

  useEffect(() => {
    const current = observeBrowserSession(locale, setSession);
    observer.current = current;
    return () => current.stop();
  }, [locale]);

  const matchesSession = useCallback(
    (userId: number, marker: string) =>
      session?.user.id === userId &&
      session.marker === marker &&
      getSessionMarker() === marker,
    [session],
  );
  const logout = async () => {
    if (session) await observer.current?.logout(session);
  };
  const status: AuthStatus =
    session === undefined
      ? "loading"
      : session
        ? "authenticated"
        : "unauthenticated";
  return (
    <AuthContext.Provider
      value={{
        user: session?.user ?? null,
        status,
        sessionMarker: session?.marker ?? null,
        matchesSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// 在任何客户端组件中调用，获取当前登录状态
export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
