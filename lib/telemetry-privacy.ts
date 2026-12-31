import type { Event } from "@sentry/nextjs";

// 只上报排错所需的请求元数据。会话交换、登录和模型请求的正文可能有用户凭据。
export function sanitizeTelemetry<T extends Pick<Event, "request">>(
  event: T,
): T {
  const req = event.request;
  if (!req) return event;
  delete req.data;
  delete req.cookies;
  delete req.query_string;
  if (req.url) req.url = req.url.split(/[?#]/, 1)[0];
  if (req.headers) {
    const allowed = new Set([
      "content-type",
      "accept",
      "accept-language",
      "user-agent",
    ]);
    for (const key of Object.keys(req.headers)) {
      if (!allowed.has(key.toLowerCase())) delete req.headers[key];
    }
  }
  return event;
}
