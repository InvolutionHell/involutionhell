"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

export default function ProfileError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const t = useTranslations("profile.requestFailure");
  // reset 只会重放失败的服务端输出。retry 会重新获取该路由的数据。
  return (
    <main className="min-h-screen bg-[var(--background)] flex items-center justify-center px-6 py-24">
      <div
        role="alert"
        className="max-w-xl w-full border border-[var(--foreground)] p-8 lg:p-12 flex flex-col gap-6"
      >
        <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-[#CC0000]">
          {t("label")}
        </div>
        <h1 className="font-serif text-3xl md:text-4xl font-black uppercase tracking-tight text-[var(--foreground)]">
          {t("title")}
        </h1>
        <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
          {t("description")}
        </p>
        {error.digest ? (
          <p className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">
            {t("reference", { digest: error.digest })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            onClick={retry}
            className="font-mono text-xs uppercase tracking-widest px-4 py-2 border border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)] hover:bg-[#CC0000] hover:border-[#CC0000] transition-colors"
          >
            {t("retry")}
          </button>
          <Link
            href="/"
            className="font-mono text-xs uppercase tracking-widest px-4 py-2 border border-[var(--foreground)] hover:bg-[var(--foreground)] hover:text-[var(--background)] transition-colors"
          >
            {t("home")}
          </Link>
          <Link
            href="/rank"
            className="font-mono text-xs uppercase tracking-widest px-4 py-2 border border-[var(--foreground)] hover:bg-[var(--foreground)] hover:text-[var(--background)] transition-colors"
          >
            {t("rank")}
          </Link>
        </div>
      </div>
    </main>
  );
}
