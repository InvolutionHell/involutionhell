import * as Sentry from "@sentry/nextjs";
import { sanitizeTelemetry } from "@/lib/telemetry-privacy";

// 只由客户端入口在生产环境按需加载。保留性能采样，关闭回放及操作记录。
export function startBrowserMonitoring(dsn: string) {
  Sentry.init({
    dsn,
    sendDefaultPii: false,
    maxBreadcrumbs: 0,
    tracesSampleRate: 0.1,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    debug: false,
    beforeSend: sanitizeTelemetry,
    beforeSendTransaction: sanitizeTelemetry,
  });
  return Sentry.captureRouterTransitionStart;
}
