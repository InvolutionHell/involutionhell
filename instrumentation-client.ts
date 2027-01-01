import { publicSentryDsn } from "@/lib/sentry-public-dsn";

// Next.js 只会自动运行这个入口。未启用监控时不下载浏览器 SDK。
type RouterHook = typeof import("@sentry/nextjs").captureRouterTransitionStart;
let onNavigation: RouterHook | undefined;

const dsn = publicSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
if (process.env.NODE_ENV === "production" && dsn) {
  void import("./lib/sentry-browser")
    .then(({ startBrowserMonitoring }) => {
      onNavigation = startBrowserMonitoring(dsn);
    })
    .catch(() => {
      // 监控脚本加载失败时允许页面正常水合。
    });
}

export function onRouterTransitionStart(...args: Parameters<RouterHook>) {
  onNavigation?.(...args);
}
