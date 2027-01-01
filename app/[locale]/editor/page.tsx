"use client";

import { useEffect } from "react";
import { useSensitivePath } from "@/app/components/SensitiveLink";
import { useAuth } from "@/lib/use-auth";
import { useEditorStore } from "@/lib/editor-store";
import { EditorPageClient } from "./EditorPageClient";

/**
 * 编辑器页面 - 客户端组件
 * 在客户端核验当前会话后再挂载对应用户的草稿。
 */
export default function EditorPage() {
  const { user, status } = useAuth();
  const login = useSensitivePath("/login");
  const ownerId = useEditorStore((state) => state.ownerId);

  useEffect(() => {
    // 状态确认后，未登录则跳转到登录页
    if (status === "unauthenticated") {
      if (ownerId !== null) useEditorStore.getState().reset();
      window.location.replace(`${login}?callbackUrl=/editor`);
    } else if (user && user.id !== ownerId) {
      useEditorStore.getState().reset(user.id);
    }
  }, [status, login, user, ownerId]);

  // 加载中显示骨架占位
  if (status === "loading" || (user && user.id !== ownerId)) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="size-8 rounded-full bg-muted animate-pulse" />
      </div>
    );
  }

  // 未登录时先不渲染内容（useEffect 会触发跳转）
  if (!user) return null;

  return (
    <div className="min-h-screen bg-background">
      <EditorPageClient user={user} />
    </div>
  );
}
