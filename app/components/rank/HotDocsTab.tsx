"use client";

import { useReducer, useEffect } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { LoadingStatus } from "@/app/components/LoadingStatus";
import { topDocHref } from "@/lib/top-doc-href";

type HotDoc = {
  path: string;
  title?: string;
  views: number;
};

type WindowParam = "7d" | "30d" | "all";

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ok"; docs: HotDoc[] };

type Action = { type: "ok"; docs: HotDoc[] } | { type: "error" };

function reducer(_: State, action: Action): State {
  if (action.type === "ok") return { status: "ok", docs: action.docs };
  return { status: "error" };
}

function isHotDocList(value: unknown): value is HotDoc[] {
  return (
    Array.isArray(value) &&
    value.every(
      (doc) =>
        typeof doc?.path === "string" &&
        Number.isFinite(doc.views) &&
        (doc.title == null || typeof doc.title === "string"),
    )
  );
}

export function HotDocsTab({ windowParam }: { windowParam: WindowParam }) {
  const t = useTranslations("rank");
  const handleWindowChange = (w: WindowParam) => {
    const url = new URL(globalThis.location.href);
    url.searchParams.set("window", w);
    globalThis.history.replaceState(null, "", url.toString());
  };

  const windowOptions: { label: string; value: WindowParam }[] = [
    { label: t("week"), value: "7d" },
    { label: t("month"), value: "30d" },
    { label: t("all"), value: "all" },
  ];

  return (
    <div>
      {/* 窗口切换 */}
      <div className="flex gap-0 mb-8 border border-[var(--foreground)]">
        {windowOptions.map((opt) => (
          <button
            key={opt.value}
            aria-pressed={windowParam === opt.value}
            onClick={() => handleWindowChange(opt.value)}
            className={`flex-1 py-2 font-mono text-xs uppercase tracking-widest transition-colors ${
              windowParam === opt.value
                ? "bg-[var(--foreground)] text-[var(--background)]"
                : "bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--foreground)]/10"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* 切换时间范围只重置结果，按钮保留键盘焦点。 */}
      <HotDocsResults key={windowParam} windowParam={windowParam} />
    </div>
  );
}

function HotDocsResults({ windowParam }: { windowParam: WindowParam }) {
  const locale = useLocale();
  const t = useTranslations();
  const [state, dispatch] = useReducer(reducer, { status: "loading" });

  useEffect(() => {
    let cancelled = false;

    // sessionStorage 缓存：同一会话内切换 tab 或来回进出 /rank 不再重复请求
    // 后端 Caffeine 缓存 10 分钟，前端这里保持 5 分钟避免展示太旧数据
    const CACHE_TTL_MS = 5 * 60 * 1000;
    const cacheKey = `hot-docs:${windowParam}:20`;
    try {
      const raw = sessionStorage.getItem(cacheKey);
      if (raw) {
        const cached = JSON.parse(raw) as { ts: number; docs: HotDoc[] };
        const age = Date.now() - cached.ts;
        if (age >= 0 && age < CACHE_TTL_MS && isHotDocList(cached.docs)) {
          // 命中缓存：直接渲染，跳过网络请求；没有 loading 闪烁
          dispatch({ type: "ok", docs: cached.docs });
          return;
        }
      }
    } catch {
      // sessionStorage 在隐私模式 / 配额超限会抛错，降级到正常请求
    }

    fetch(`/analytics/top-docs?window=${windowParam}&limit=20`)
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json() as Promise<{
          success: boolean;
          data: HotDoc[];
        }>;
      })
      .then((body) => {
        if (!body.success || !isHotDocList(body.data)) throw new Error();
        if (cancelled) return;
        const docs = body.data;
        dispatch({ type: "ok", docs });
        // 写入会话缓存，下次切 tab 秒回
        try {
          sessionStorage.setItem(
            cacheKey,
            JSON.stringify({ ts: Date.now(), docs }),
          );
        } catch {
          // 写失败不影响展示
        }
      })
      .catch(() => {
        if (!cancelled) dispatch({ type: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [windowParam]);

  return (
    <div>
      {/* 加载状态 */}
      {state.status === "loading" && (
        <>
          <LoadingStatus target="hotDocs" />
          <div
            aria-hidden="true"
            className="flex flex-col gap-3 motion-safe:animate-pulse"
          >
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="border border-[var(--foreground)] p-4 bg-muted h-20"
              />
            ))}
          </div>
        </>
      )}

      {/* 错误状态 */}
      {state.status === "error" && (
        <div
          role="alert"
          className="border border-[var(--foreground)] p-8 text-center"
        >
          <p className="font-mono text-sm uppercase tracking-widest text-neutral-500">
            {t("rank.failed")}
          </p>
        </div>
      )}

      {/* 空状态 */}
      {state.status === "ok" && state.docs.length === 0 && (
        <div className="border border-[var(--foreground)] p-8 text-center">
          <p className="font-mono text-sm uppercase tracking-widest text-neutral-500">
            {t("hotDocs.empty")}
          </p>
        </div>
      )}

      {/* 列表 */}
      {state.status === "ok" && state.docs.length > 0 && (
        <div className="flex flex-col gap-3">
          {state.docs.map((doc, idx) => (
            <Link
              key={doc.path}
              href={topDocHref(locale, doc.path)}
              className="group w-full flex items-center gap-4 border border-[var(--foreground)] p-4 bg-[var(--background)] hard-shadow-hover transition-all"
            >
              <div className="font-mono text-2xl font-bold w-12 text-center text-[var(--foreground)] shrink-0">
                #{idx + 1}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-serif text-xl font-bold text-[var(--foreground)] truncate group-hover:underline decoration-2 decoration-[#CC0000] underline-offset-4">
                  {doc.title || doc.path}
                </div>
                <div className="font-mono text-xs uppercase text-neutral-500 mt-1 truncate">
                  {doc.path}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-serif font-black text-2xl text-[#CC0000]">
                  {doc.views.toLocaleString(locale)}
                </div>
                <div className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">
                  {t("rank.views")}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
