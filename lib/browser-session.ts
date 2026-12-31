"use client";

import type { UserView } from "@/lib/use-auth";

export const SESSION_MARKER_KEY = "ih.session.marker";
const legacyKey = "satoken";
const validMarker = (value: unknown): value is string =>
  typeof value === "string" && /^ih1\.[0-9a-f]{64}$/.test(value);

type Session = { marker: string; user: UserView };
type SessionRequest =
  | { action: "exchange"; token: string }
  | { action: "current"; marker: string | null }
  | { action: "logout"; marker: string };

// Set-Cookie 在 JS 收到响应之前生效。登录/退出需跨标签串行，核验之间则允许并发。
// 不支持 Web Locks 的浏览器仍会在改动本地存储前核对发请求时的快照。
function withSessionLock<T>(mode: LockMode, run: () => Promise<T>) {
  const locks =
    typeof window === "undefined" ? undefined : window.navigator?.locks;
  return locks ? locks.request("ih-browser-session", { mode }, run) : run();
}

// 标记只用于核对请求来自哪次登录，不能把旧令牌当作标记发给业务接口。
export function getSessionMarker(): string | null {
  try {
    const value = localStorage.getItem(SESSION_MARKER_KEY);
    return validMarker(value) ? value : null;
  } catch {
    return null;
  }
}

function snapshot() {
  const stored = localStorage.getItem(SESSION_MARKER_KEY);
  const legacy = localStorage.getItem(legacyKey);
  const unchanged = () =>
    localStorage.getItem(SESSION_MARKER_KEY) === stored &&
    localStorage.getItem(legacyKey) === legacy;
  return { marker: validMarker(stored) ? stored : null, legacy, unchanged };
}

function clearIfCurrent(saved: ReturnType<typeof snapshot>) {
  if (!saved.unchanged()) return;
  if (saved.legacy !== null) localStorage.removeItem(legacyKey);
  localStorage.removeItem(SESSION_MARKER_KEY);
}

async function post(body: SessionRequest) {
  const response = await fetch("/api/browser-session", {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "x-ih-session": "1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new Error("会话服务暂不可用");
  });
  if (response.status === 401 || response.status === 409) return null;
  if (!response.ok) throw new Error("会话服务暂不可用");
  return response;
}

async function readSession(
  saved: ReturnType<typeof snapshot>,
  request: Exclude<SessionRequest, { action: "logout" }>,
): Promise<Session | null> {
  const response = await post(request);
  if (!response) {
    if (request.action === "current" || request.token === saved.legacy) {
      clearIfCurrent(saved);
    }
    return null;
  }
  const result = await response.json().catch(() => null);
  if (
    !validMarker(result?.marker) ||
    !Number.isSafeInteger(result?.user?.id) ||
    typeof result.user.username !== "string" ||
    result.user.enabled === false ||
    (request.action === "current" &&
      request.marker &&
      request.marker !== result.marker)
  ) {
    throw new Error("会话服务响应无效");
  }
  const { marker, user } = result;
  // 旧请求返回时，别的标签页可能已经退出或切换账号。
  if (!saved.unchanged()) {
    return getSessionMarker() === marker ? { marker, user } : null;
  }
  if (saved.marker !== marker) localStorage.setItem(SESSION_MARKER_KEY, marker);
  if (saved.legacy !== null) localStorage.removeItem(legacyKey);
  return { marker, user };
}

export async function exchangeSession(token: string): Promise<Session> {
  const session = await withSessionLock("exclusive", () =>
    readSession(snapshot(), { action: "exchange", token }),
  );
  if (!session) throw new Error("登录已失效或会话已变更");
  return session;
}

export async function loadBrowserSession(): Promise<Session | null> {
  const saved = snapshot();
  const migrate = !saved.marker && saved.legacy;
  return withSessionLock(migrate ? "exclusive" : "shared", async () => {
    // 排在前面的登录可能刚写入本页标记，当前标签不会再收到自己的 storage 事件。
    // 仅核验锁内的有效新标记，不重放旧令牌，也不在退出后用空标记恢复 Cookie。
    if (!saved.unchanged()) {
      const latest = snapshot();
      if (!latest.marker) return null;
      return readSession(latest, { action: "current", marker: latest.marker });
    }
    return readSession(
      saved,
      migrate
        ? { action: "exchange", token: migrate }
        : { action: "current", marker: saved.marker },
    );
  });
}

export async function endBrowserSession(marker: string): Promise<void> {
  await withSessionLock("exclusive", async () => {
    const saved = snapshot();
    if (saved.marker !== marker) return;
    const response = await post({ action: "logout", marker });
    if (response && response.status !== 204) throw new Error("退出登录未确认");
    clearIfCurrent(saved);
  });
}
