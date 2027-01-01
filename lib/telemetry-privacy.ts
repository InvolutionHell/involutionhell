import type { Event } from "@sentry/nextjs";

// 只复制排错所需的字段，不修改 SDK 可能跨事件复用的对象。
function pick<T extends object, K extends keyof T>(source: T, ...keys: K[]) {
  const result = {} as Pick<T, K>;
  for (const key of keys) {
    if (source[key] !== undefined) result[key] = source[key];
  }
  return result;
}

// 仅保留已知路由段，用户名、文章名及未知动态参数统一替换。
const routes = new Set(
  (
    "zh en [locale] docs admin community database events new edit users editor feed submit " +
    "login verify privacy rank settings share sso authorize u posts shares works " +
    "api browser-session chat suggestions docs-tree indexnow public homepage-events top-docs upload " +
    "auth me logout oauth bind callback analytics user-center profile [username] [id] [slug] [...slug]"
  ).split(" "),
);

function route(value: unknown) {
  if (typeof value !== "string") return;
  const parts =
    /^((?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) )?(https?:\/\/[^/?#\s]+)?(\/[^?#\s]*)?$/i.exec(
      value.split(/[?#]/, 1)[0],
    );
  if (!parts || (!parts[2] && !parts[3])) return;
  const [, method = "", origin = "", path = "/"] = parts;
  const segments = path.split("/").map((segment, index, all) => {
    if (all[index - 1] === "u") return "[username]";
    return !segment || routes.has(segment) ? segment : "[id]";
  });
  return method + origin.replace(/\/\/.*@/, "//") + segments.join("/");
}

// 性能脚本可能跨站内导航存活。发送时再次校验来源和页面，复用路由脱敏规则。
export function sanitizeSpeedVital(
  data: { type: "vital"; url: string; route?: string },
  origin: string,
) {
  let url: URL;
  try {
    url = new URL(data.url, origin);
  } catch {
    return null;
  }
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    /^(?:\/(?:zh|en))?\/(?:login|sso|settings|admin|charity)(?:\/|$)/i.test(
      url.pathname,
    )
  )
    return null;
  const path = route(url.pathname);
  if (!path) return null;
  return { type: data.type, url: origin + path, route: path };
}

// 堆栈和源码映射统一只留脚本文件名，去除本机用户目录、来源和查询参数。
function scriptName(value?: string) {
  const name = value?.split(/[?#]/, 1)[0].split(/[/\\]/).pop();
  return name && /^[\w.~-]+\.[cm]?[jt]sx?$/i.test(name) ? name : undefined;
}

const traceKeys = [
  "trace_id",
  "span_id",
  "parent_span_id",
  "op",
  "status",
  "origin",
] as const;

// 错误事件和性能事件共用入口。没有 request 时，异常文本、面包屑和追踪属性也可能携带用户输入。
export function sanitizeTelemetry<T extends Event>(
  event: T,
): Event & Pick<T, "type"> {
  const clean: Event & Pick<T, "type"> = pick(
    event,
    "type",
    "event_id",
    "timestamp",
    "start_timestamp",
    "level",
    "platform",
    "release",
    "dist",
    "environment",
    "sdk",
    "measurements",
    "transaction_info",
  );
  if (event.transaction)
    clean.transaction = route(event.transaction) ?? "[filtered]";
  if (event.message || event.logentry) clean.message = "[filtered]";

  const request = event.request;
  if (request) {
    clean.request = { method: request.method, url: route(request.url) };
    for (const [key, value] of Object.entries(request.headers ?? {})) {
      if (key.toLowerCase() !== "content-type" || typeof value !== "string")
        continue;
      const mime = value.split(";", 1)[0].trim();
      if (
        /^(?:application\/(?:json|x-www-form-urlencoded)|multipart\/form-data|text\/plain)$/i.test(
          mime,
        )
      ) {
        clean.request.headers = { [key]: mime };
      }
    }
  }

  if (event.exception?.values) {
    clean.exception = {
      values: event.exception.values.map(({ type, mechanism, stacktrace }) => ({
        type: type || "Error",
        mechanism: mechanism && pick(mechanism, "type", "handled"),
        stacktrace: stacktrace && {
          frames: stacktrace.frames?.map((frame) => ({
            ...pick(frame, "lineno", "colno", "in_app", "debug_id"),
            filename: scriptName(frame.filename ?? frame.abs_path),
          })),
        },
      })),
    };
  }
  if (event.debug_meta?.images) {
    clean.debug_meta = {
      images: event.debug_meta.images.flatMap(
        ({ type, debug_id, code_file }) => {
          const filename = scriptName(code_file);
          return type === "sourcemap" && filename
            ? [{ type, debug_id, code_file: filename }]
            : [];
        },
      ),
    };
  }

  const { trace, nextjs, response } = event.contexts ?? {};
  clean.contexts = {};
  if (trace) clean.contexts.trace = pick(trace, ...traceKeys);
  if (response) clean.contexts.response = pick(response, "status_code");
  if (nextjs) {
    clean.contexts.nextjs = {
      request_path: route(nextjs.request_path),
      router_path: route(nextjs.router_path),
    };
  }
  if (event.spans) {
    clean.spans = event.spans.map((span) => ({
      ...pick(
        span,
        ...traceKeys,
        "start_timestamp",
        "timestamp",
        "exclusive_time",
      ),
      data: {},
    }));
  }

  // SDK 会把动态采样上下文单独写入信封头，其中的原始事务名也要移除。
  const metadata = event.sdkProcessingMetadata;
  if (metadata) {
    clean.sdkProcessingMetadata = pick(metadata, "spanCountBeforeProcessing");
    if (metadata.dynamicSamplingContext) {
      clean.sdkProcessingMetadata.dynamicSamplingContext = pick(
        metadata.dynamicSamplingContext,
        "trace_id",
        "public_key",
        "sample_rate",
        "sample_rand",
        "sampled",
        "environment",
        "release",
        "org_id",
      );
    }
  }
  return clean;
}
