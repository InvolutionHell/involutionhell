// Next.js 只会自动运行这个入口。未启用监控时不下载浏览器 SDK。
type RouterHook = typeof import("@sentry/nextjs").captureRouterTransitionStart;
let onNavigation: RouterHook | undefined;

function publicDsn(raw: string | undefined) {
  if (!raw?.trim()) return;
  try {
    const url = new URL(raw.trim());
    if (
      url.protocol === "https:" &&
      url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /\/\d+\/?$/.test(url.pathname)
    )
      return url.href;
  } catch {
    // 无效地址只禁用监控，不影响站点初始化，也不输出配置值。
  }
}

const dsn = publicDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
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
