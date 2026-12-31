"use client";

import { useLayoutEffect, useMemo } from "react";
import { useAuth } from "@/lib/use-auth";

type AccountPath =
  | "/api/charity-board"
  | "/api/community/links"
  | "/api/user-center/preferences"
  | "/api/user-center/identities"
  | `/api/user-center/identities/${string}`
  | `/oauth/bind/${string}`;

// 请求始终使用创建表单时已核验的身份。跨标签换号后，旧表单不能改用新标记提交旧值。
export function bindAccountForm(
  userId: number,
  marker: string,
  matchesSession: (userId: number, marker: string) => boolean,
) {
  let mounted = true;
  function attach() {
    mounted = true;
    return () => {
      mounted = false;
    };
  }
  const isCurrent = () => mounted && matchesSession(userId, marker);
  async function request(path: AccountPath, init: RequestInit = {}) {
    if (!isCurrent()) return null;
    const headers = new Headers(init.headers);
    headers.set(
      path === "/api/charity-board" ? "x-satoken" : "satoken",
      marker,
    );
    const response = await fetch(path, { ...init, headers, redirect: "error" });
    const body = await response.json().catch(() => null);
    if (!isCurrent()) return null;
    return { ok: response.ok, status: response.status, body };
  }
  return { key: `${userId}:${marker}`, userId, isCurrent, request, attach };
}

export type AccountForm = ReturnType<typeof bindAccountForm>;

export function useAccountForm() {
  const { user, status, sessionMarker, matchesSession } = useAuth();
  const form = useMemo(
    () =>
      status === "authenticated" && user && sessionMarker
        ? bindAccountForm(user.id, sessionMarker, matchesSession)
        : null,
    [status, user, sessionMarker, matchesSession],
  );
  // 退出请求未完成时磁盘标记仍有效，卸载旧表单后也需阻止迟到的跳转和主题更新。
  useLayoutEffect(() => form?.attach(), [form]);
  return { user, status, form };
}
