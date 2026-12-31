"use client";

import { type FormEvent, useState } from "react";
import { useTranslations } from "next-intl";
import { DocsDestinationForm } from "@/app/components/DocsDestinationForm";
import { MIN_DESCRIPTION_LENGTH } from "@/lib/docs-description.mjs";
import { githubConstants } from "@/lib/github";
import {
  needsDescriptionHint,
  openDocsDraft,
  recordPostPullRequest,
  type PostDraft,
} from "@/lib/post-promotion";

interface Props extends PostDraft {
  postId: number;
  initialPrUrl: string | null;
  variant?: "detail" | "card";
}

export function PromoteToDocsButton({
  postId,
  initialPrUrl,
  variant = "detail",
  ...post
}: Props) {
  const t = useTranslations("postPromotion");
  const [prUrl, setPrUrl] = useState(initialPrUrl);
  const [selecting, setSelecting] = useState(false);
  const [destinationPath, setDestinationPath] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function closeForm() {
    setSelecting(false);
    setDestinationPath("");
    setError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const input = new FormData(event.currentTarget).get("prUrl");
    setSaving(true);
    setError("");
    try {
      const link = await recordPostPullRequest(postId, String(input ?? ""));
      if (!link) {
        setError(t("invalidUrl"));
        return;
      }
      setPrUrl(link);
      closeForm();
    } catch (err) {
      const timedOut =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError");
      setError(t(timedOut ? "saveTimedOut" : "saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  if (selecting) {
    return (
      <div className="flex min-w-0 max-w-sm flex-col gap-2">
        <DocsDestinationForm onChange={setDestinationPath} />
        {needsDescriptionHint(destinationPath, post) && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("descriptionHint", { minimum: MIN_DESCRIPTION_LENGTH })}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={closeForm}
            disabled={saving}
            className="font-mono text-[10px] uppercase tracking-widest text-neutral-400 hover:text-[var(--foreground)] transition-colors"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={!destinationPath || saving}
            onClick={() => openDocsDraft(destinationPath, post)}
            className="font-mono text-[11px] uppercase tracking-widest border border-[var(--foreground)] px-4 py-1.5 hover:bg-[var(--foreground)] hover:text-[var(--background)] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t("openGithub")} →
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-2 text-sm">
          <label>
            {t("prLabel")}
            <input
              name="prUrl"
              type="url"
              required
              disabled={saving}
              placeholder={`${githubConstants.repoBaseUrl}/pull/123`}
              className="block w-full border border-border p-2 text-sm"
            />
          </label>
          {error && (
            <p role="alert" className="text-red-600">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={saving}
            className="border border-current px-4 py-1.5 disabled:opacity-50"
          >
            {saving ? t("saving") : t("save")}
          </button>
        </form>
      </div>
    );
  }

  const idleClass =
    variant === "detail"
      ? "border border-[var(--foreground)] px-4 py-1.5 font-mono text-[11px] uppercase tracking-widest hover:bg-[var(--foreground)] hover:text-[var(--background)] transition-all"
      : "font-mono text-[10px] hover:text-[#CC0000] transition-colors";

  return (
    <>
      {prUrl && (
        <a
          href={prUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm underline"
        >
          {t("view")}
        </a>
      )}
      <button
        type="button"
        onClick={() => setSelecting(true)}
        className={idleClass}
      >
        {prUrl ? t("resubmit") : t("submit")} →
      </button>
    </>
  );
}
