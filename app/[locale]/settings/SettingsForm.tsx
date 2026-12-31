"use client";

// 用户偏好设置表单（Client Component）
// 负责：拉取偏好数据、渲染编辑 UI、提交保存、同步 ThemeProvider

import { useAccountForm, type AccountForm } from "@/lib/account-form";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTheme } from "@/app/components/ThemeProvider";

// 与后端 preferences 字段一一对应
interface UserPreferences {
  theme: "light" | "dark" | "system";
  language: "zh" | "en";
  aiDefaultProvider: "intern" | "openai" | "gemini";
}

const DEFAULT_PREFS: UserPreferences = {
  theme: "system",
  language: "zh",
  aiDefaultProvider: "intern",
};

// 设置与个人资料共用同一个接口，只读写这个表单负责的字段。
export function settingsPreferences(
  raw: Partial<UserPreferences>,
): UserPreferences {
  return {
    theme:
      raw.theme === "light" || raw.theme === "dark"
        ? raw.theme
        : DEFAULT_PREFS.theme,
    language: raw.language === "en" ? "en" : DEFAULT_PREFS.language,
    aiDefaultProvider:
      raw.aiDefaultProvider === "openai" || raw.aiDefaultProvider === "gemini"
        ? raw.aiDefaultProvider
        : DEFAULT_PREFS.aiDefaultProvider,
  };
}

// 从 document.cookie 读取 locale，返回 "zh" | "en" | null
function getLocaleCookie(): "zh" | "en" | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)locale=([^;]+)/);
  const val = match?.[1];
  return val === "zh" || val === "en" ? val : null;
}

// 骨架屏占位
function SkeletonRow() {
  return (
    <div className="animate-pulse flex flex-col gap-2">
      <div className="h-4 bg-neutral-200 dark:bg-neutral-700 rounded w-24" />
      <div className="h-10 bg-neutral-100 dark:bg-neutral-800 rounded w-full" />
    </div>
  );
}

export function SettingsForm() {
  const { status, form } = useAccountForm();
  const router = useRouter();
  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login?redirect=/settings");
    }
  }, [status, router]);
  if (!form) return status === "loading" ? <SettingsSkeleton /> : null;
  return <SettingsFields key={form.key} form={form} />;
}

function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <SkeletonRow />
      <SkeletonRow />
      <SkeletonRow />
    </div>
  );
}

function SettingsFields({ form }: { form: AccountForm }) {
  const { theme: currentTheme, setTheme } = useTheme();
  const router = useRouter();
  const t = useTranslations("settings");

  // 初始值：主题从 ThemeProvider 读（避免表单与页面实际主题不一致），
  // 语言从 locale cookie 读（与 middleware 写的值保持同步）
  const [prefs, setPrefs] = useState<UserPreferences>(() => ({
    ...DEFAULT_PREFS,
    theme: currentTheme as UserPreferences["theme"],
    language: getLocaleCookie() ?? DEFAULT_PREFS.language,
  }));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    msg: string;
  } | null>(null);
  // toast 定时器 ref：新 toast / 卸载时清掉旧 timer，避免 setState on unmounted
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((type: "success" | "error", msg: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, msg });
    toastTimerRef.current = setTimeout(() => setToast(null), 3000);
  }, []);

  // 监听全局 ThemeProvider 的主题变化（比如 Header 的 ThemeToggle）
  // 把变化同步到表单选中态，避免"外部切换了但 settings 还显示旧值"
  useEffect(() => {
    setPrefs((p) =>
      p.theme === currentTheme
        ? p
        : { ...p, theme: currentTheme as UserPreferences["theme"] },
    );
  }, [currentTheme]);

  // 拉取偏好数据
  useEffect(() => {
    const controller = new AbortController();
    form
      .request("/api/user-center/preferences", { signal: controller.signal })
      .then((res) => {
        if (!res || controller.signal.aborted) return;
        if (!res.ok) throw new Error(t("toast.fetchFail"));
        const { body } = res;
        if (body?.success && body?.data) {
          // 保留用户在等待期间通过顶栏切换的当前主题。
          setPrefs((current) => ({
            ...settingsPreferences(body.data),
            theme: current.theme,
          }));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && form.isCurrent())
          showToast("error", t("toast.loadError"));
      })
      .finally(() => {
        if (!controller.signal.aborted && form.isCurrent()) setLoading(false);
      });
    return () => controller.abort();
  }, [form, showToast, t]);

  // 组件卸载时清掉残留 toast timer
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  async function handleSave() {
    if (!form.isCurrent()) {
      showToast("error", t("toast.tokenMissingSave"));
      return;
    }
    setSaving(true);
    try {
      const res = await form.request("/api/user-center/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settingsPreferences(prefs)),
      });
      if (!res || !form.isCurrent()) return;
      if (!res.ok || !res.body || res.body.success === false)
        throw new Error(t("toast.saveFail"));
      const { body } = res;
      if (body?.data) {
        const merged = settingsPreferences(body.data);
        setPrefs(merged);
        // 主题变化立即同步到 ThemeProvider（同步写 localStorage）
        setTheme(merged.theme);
        // 语言变化写回 cookie，供文档页 Server Component 读取
        document.cookie = `locale=${merged.language};path=/;max-age=${60 * 60 * 24 * 365};samesite=lax`;
        // Server Component（文档 sidebar / 正文）读 cookie，必须刷新 RSC 才能反映新 locale
        router.refresh();
      }
      showToast("success", t("toast.saveSuccess"));
    } catch {
      if (form.isCurrent()) showToast("error", t("toast.saveFail"));
    } finally {
      if (form.isCurrent()) setSaving(false);
    }
  }

  if (loading) return <SettingsSkeleton />;

  const themeOptions: { value: UserPreferences["theme"]; label: string }[] = [
    { value: "light", label: t("theme.light") },
    { value: "dark", label: t("theme.dark") },
    { value: "system", label: t("theme.system") },
  ];

  const langOptions: { value: UserPreferences["language"]; label: string }[] = [
    { value: "zh", label: "中文" },
    { value: "en", label: "English" },
  ];

  const aiOptions: {
    value: UserPreferences["aiDefaultProvider"];
    label: string;
  }[] = [
    { value: "intern", label: t("ai.intern") },
    { value: "openai", label: "OpenAI" },
    { value: "gemini", label: "Gemini" },
  ];

  return (
    <div className="flex flex-col gap-10">
      {/* Toast 提示 */}
      {toast && (
        <div
          className={`border px-4 py-3 font-mono text-sm ${
            toast.type === "success"
              ? "border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]"
              : "border-red-500 text-red-600 dark:text-red-400"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* 主题设置 */}
      <section>
        <label className="block font-serif font-bold text-lg mb-3">
          {t("theme.label")}
        </label>
        <div className="flex gap-0 border border-[var(--foreground)]">
          {themeOptions.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                if (!form.isCurrent()) return;
                // 立即同步到 ThemeProvider，避免"表单已选但页面没变"的割裂感
                setPrefs((p) => ({ ...p, theme: value }));
                setTheme(value);
              }}
              className={`flex-1 py-2 px-4 font-mono text-sm uppercase transition-colors ${
                prefs.theme === value
                  ? "bg-[var(--foreground)] text-[var(--background)]"
                  : "bg-transparent text-[var(--foreground)] hover:bg-neutral-100 dark:hover:bg-neutral-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* 语言设置 */}
      <section>
        <label className="block font-serif font-bold text-lg mb-3">
          {t("language.label")}
        </label>
        <div className="flex gap-0 border border-[var(--foreground)]">
          {langOptions.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                if (!form.isCurrent()) return;
                setPrefs((p) => ({ ...p, language: value }));
                // 写 cookie 覆盖 middleware 的 IP 判断，让文档页 Server Component 读取
                document.cookie = `locale=${value};path=/;max-age=${60 * 60 * 24 * 365};samesite=lax`;
                // 立即刷新 RSC，让 sidebar / 正文按新 locale 重渲染（不刷会看起来没生效）
                router.refresh();
              }}
              className={`flex-1 py-2 px-4 font-mono text-sm uppercase transition-colors ${
                prefs.language === value
                  ? "bg-[var(--foreground)] text-[var(--background)]"
                  : "bg-transparent text-[var(--foreground)] hover:bg-neutral-100 dark:hover:bg-neutral-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* AI 默认提供商 */}
      <section>
        <label className="block font-serif font-bold text-lg mb-3">
          {t("ai.label")}
        </label>
        <div className="flex gap-0 border border-[var(--foreground)]">
          {aiOptions.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() =>
                setPrefs((p) => ({ ...p, aiDefaultProvider: value }))
              }
              className={`flex-1 py-2 px-4 font-mono text-sm transition-colors ${
                prefs.aiDefaultProvider === value
                  ? "bg-[var(--foreground)] text-[var(--background)]"
                  : "bg-transparent text-[var(--foreground)] hover:bg-neutral-100 dark:hover:bg-neutral-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* 提交按钮 */}
      <div className="border-t border-neutral-200 dark:border-neutral-700 pt-6">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="font-mono text-sm uppercase tracking-widest px-8 py-3 border-2 border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)] hover:bg-transparent hover:text-[var(--foreground)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? t("saving") : t("save")}
        </button>
      </div>
    </div>
  );
}
