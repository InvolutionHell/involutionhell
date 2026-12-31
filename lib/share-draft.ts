"use client";

import { useState } from "react";
import { useAccountForm, type AccountForm } from "@/lib/account-form";

type ShareDraft = {
  ownerId: number | null;
  url: string;
  recommendation: string;
};

export function useShareDraft(url = "", recommendation = "") {
  const { user, status, form } = useAccountForm();
  const [draft, setDraft] = useState<ShareDraft>({
    ownerId: null,
    url,
    recommendation,
  });
  // 链接预填的内容在首次确认登录时归属该账号，之后只保留在当前页面内存中。
  if (form && draft.ownerId === null && (draft.url || draft.recommendation)) {
    setDraft({ ...draft, ownerId: form.userId });
  }
  const blocked = draft.ownerId !== null && draft.ownerId !== form?.userId;

  function update(patch: Partial<Pick<ShareDraft, "url" | "recommendation">>) {
    if (!form || blocked) return;
    setDraft((previous) => {
      const next = { ...previous, ...patch };
      return {
        ...next,
        ownerId: next.url || next.recommendation ? form.userId : null,
      };
    });
  }

  return { user, status, form, draft, blocked, update };
}

export async function submitShareDraft(
  form: AccountForm | null,
  draft: ShareDraft,
  signal: AbortSignal,
) {
  if (!form || draft.ownerId !== form.userId) return null;
  return form.request("/api/community/links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: draft.url.trim(),
      recommendation: draft.recommendation.trim() || undefined,
    }),
    signal,
  });
}
