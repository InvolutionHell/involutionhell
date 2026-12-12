"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  WORK_STAGES,
  WORK_TOPICS,
  countWorksByStage,
  countWorksByTopic,
  filterWorks,
  isWorkStage,
  isWorkTopic,
  type WorkFilter,
  type WorkSummary,
} from "@/lib/works";
import { WorkCover } from "./WorkCover";
import { WorkBadges } from "./WorkBadges";

// 筛选状态存在网址的 ?topic= / ?stage= 里，只在客户端读：页面组件读
// searchParams 会让这条 next-intl 路由退回动态渲染。
const FILTER_CHANGE_EVENT = "works:filter-change";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(FILTER_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(FILTER_CHANGE_EVENT, onChange);
  };
}

// useSyncExternalStore 要求快照引用稳定，所以返回原始 search 字符串，解析放在 useMemo 里。
const readSearch = () => window.location.search;
const serverSearch = () => "";

function parseFilter(search: string): WorkFilter {
  const params = new URLSearchParams(search);
  const topic = params.get("topic");
  const stage = params.get("stage");
  return {
    topic: isWorkTopic(topic) ? topic : null,
    stage: isWorkStage(stage) ? stage : null,
  };
}

function writeFilter(next: WorkFilter) {
  const url = new URL(window.location.href);
  for (const key of ["topic", "stage"] as const) {
    const value = next[key];
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url.toString());
  window.dispatchEvent(new Event(FILTER_CHANGE_EVENT));
}

export function WorksBrowser({ works }: { works: WorkSummary[] }) {
  const t = useTranslations("works");
  const search = useSyncExternalStore(subscribe, readSearch, serverSearch);
  const filter = useMemo(() => parseFilter(search), [search]);

  const topicCounts = useMemo(() => countWorksByTopic(works), [works]);
  const stageCounts = useMemo(() => countWorksByStage(works), [works]);
  const visible = useMemo(() => filterWorks(works, filter), [works, filter]);

  return (
    <>
      <div className="flex flex-col gap-3 mb-8">
        <FilterRow label={t("topicsLabel")}>
          <FilterButton
            active={filter.topic === null}
            onClick={() => writeFilter({ ...filter, topic: null })}
          >
            {t("all")}
          </FilterButton>
          {WORK_TOPICS.filter((tp) => topicCounts[tp] > 0).map((tp) => (
            <FilterButton
              key={tp}
              active={filter.topic === tp}
              onClick={() => writeFilter({ ...filter, topic: tp })}
            >
              {t(`topics.${tp}`)} · {topicCounts[tp]}
            </FilterButton>
          ))}
        </FilterRow>
        <FilterRow label={t("stageLabel")}>
          <FilterButton
            active={filter.stage === null}
            onClick={() => writeFilter({ ...filter, stage: null })}
          >
            {t("all")}
          </FilterButton>
          {WORK_STAGES.filter((st) => stageCounts[st] > 0).map((st) => (
            <FilterButton
              key={st}
              active={filter.stage === st}
              onClick={() => writeFilter({ ...filter, stage: st })}
            >
              {t(`stages.${st}`)} · {stageCounts[st]}
            </FilterButton>
          ))}
        </FilterRow>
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

function FilterRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label={label}
      className="flex flex-wrap items-center gap-2"
    >
      <span className="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-neutral-500">
        {label}
      </span>
      {children}
    </div>
  );
}

function FilterButton({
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

export function WorkCard({ work }: { work: WorkSummary }) {
  return (
    <li className="border border-[var(--foreground)] hover:border-[#CC0000] transition-colors group">
      <Link href={`/works/${work.slug}`} className="block h-full">
        <WorkCover work={work} />
        <div className="p-4 flex flex-col gap-2">
          <WorkBadges work={work} />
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
