"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  WORK_TOPICS,
  countWorksByTopic,
  filterWorksByTopic,
  isWorkTopic,
  type WorkSummary,
  type WorkTopic,
} from "@/lib/works";
import { WorkCover } from "./WorkCover";

// 筛选状态存在网址的 ?topic= 里，只在客户端读：页面组件读 searchParams
// 会让这条 next-intl 路由退回动态渲染。
const TOPIC_CHANGE_EVENT = "works:topic-change";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(TOPIC_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(TOPIC_CHANGE_EVENT, onChange);
  };
}

function readTopicFromUrl(): WorkTopic | null {
  const value = new URLSearchParams(window.location.search).get("topic");
  return isWorkTopic(value) ? value : null;
}

function writeTopicToUrl(next: WorkTopic | null) {
  const url = new URL(window.location.href);
  if (next) url.searchParams.set("topic", next);
  else url.searchParams.delete("topic");
  window.history.replaceState(window.history.state, "", url.toString());
  window.dispatchEvent(new Event(TOPIC_CHANGE_EVENT));
}

export function WorksBrowser({ works }: { works: WorkSummary[] }) {
  const t = useTranslations("works");
  const topic = useSyncExternalStore(subscribe, readTopicFromUrl, () => null);

  const counts = useMemo(() => countWorksByTopic(works), [works]);
  const visible = useMemo(
    () => filterWorksByTopic(works, topic),
    [works, topic],
  );

  const select = writeTopicToUrl;

  return (
    <>
      <div
        role="toolbar"
        aria-label={t("topicsLabel")}
        className="flex flex-wrap gap-2 mb-8"
      >
        <TopicButton active={topic === null} onClick={() => select(null)}>
          {t("all")} · {works.length}
        </TopicButton>
        {WORK_TOPICS.filter((tp) => counts[tp] > 0).map((tp) => (
          <TopicButton
            key={tp}
            active={topic === tp}
            onClick={() => select(tp)}
          >
            {t(`topics.${tp}`)} · {counts[tp]}
          </TopicButton>
        ))}
      </div>

      <div className="font-mono text-[10px] uppercase tracking-widest text-neutral-500 mb-4">
        {t("count", { count: visible.length })}
      </div>

      {visible.length === 0 ? (
        <div className="border border-dashed border-[var(--foreground)] p-10 text-center text-neutral-500 font-sans text-sm">
          {t("empty")}
        </div>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {visible.map((w) => (
            <WorkCard key={w.slug} work={w} />
          ))}
        </ul>
      )}
    </>
  );
}

function TopicButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`border px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest transition-colors ${
        active
          ? "border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]"
          : "border-neutral-400 text-neutral-600 dark:text-neutral-400 hover:border-[#CC0000] hover:text-[#CC0000]"
      }`}
    >
      {children}
    </button>
  );
}

function WorkCard({ work }: { work: WorkSummary }) {
  const t = useTranslations("works");
  return (
    <li className="border border-[var(--foreground)] hover:border-[#CC0000] transition-colors group">
      <Link href={`/works/${work.slug}`} className="block h-full">
        <WorkCover work={work} />
        <div className="p-4 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {work.sample && (
              <span className="font-mono text-[9px] uppercase tracking-widest text-[#CC0000] border border-[#CC0000] px-1.5 py-0.5">
                {t("sample")}
              </span>
            )}
            {work.topics.map((tp) => (
              <span
                key={tp}
                className="font-mono text-[9px] uppercase tracking-widest text-neutral-500 border border-neutral-400 px-1.5 py-0.5"
              >
                {t(`topics.${tp}`)}
              </span>
            ))}
          </div>
          <h2 className="font-serif text-lg font-black leading-snug group-hover:text-[#CC0000] transition-colors">
            {work.title}
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 line-clamp-2 leading-relaxed">
            {work.description}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-[11px] font-mono text-neutral-500">
            <span>{work.author}</span>
            <span>· {work.date}</span>
            {work.tools.length > 0 && <span>· {work.tools.join(" / ")}</span>}
          </div>
        </div>
      </Link>
    </li>
  );
}
