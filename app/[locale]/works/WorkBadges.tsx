"use client";

import { useTranslations } from "next-intl";
import type { WorkSummary } from "@/lib/works";

const BADGE =
  "font-mono text-[9px] uppercase tracking-widest border px-1.5 py-0.5";

export function WorkBadges({ work }: { work: WorkSummary }) {
  const t = useTranslations("works");
  return (
    <div className="flex flex-wrap items-center gap-2">
      {work.featured && (
        <span className={`${BADGE} border-[#CC0000] bg-[#CC0000] text-white`}>
          {t("featured")}
        </span>
      )}
      {work.sample && (
        <span className={`${BADGE} border-[#CC0000] text-[#CC0000]`}>
          {t("sample")}
        </span>
      )}
      <span
        className={`${BADGE} border-[var(--foreground)] text-[var(--foreground)]`}
      >
        {t(`stages.${work.stage}`)}
      </span>
      {work.topics.map((tp) => (
        <span
          key={tp}
          className={`${BADGE} border-neutral-400 text-neutral-500`}
        >
          {t(`topics.${tp}`)}
        </span>
      ))}
    </div>
  );
}
