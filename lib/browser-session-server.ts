import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

const hostCookie = "__Host-ih-session";
const localCookie = "ih-local-session";
const markerPattern = /^ih1\.[0-9a-f]{64}$/;
// 生产后端的 Sa-Token 使用 UUID，不接受包含空白、控制字符或浏览器版本标记的输入。
export function validToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{20,128}$/.test(value);
}

export function sessionMarker(token: string) {
  // 标记只用于发现跨标签换号。鉴权始终由后端根据 HttpOnly Cookie 中的凭据执行。
  return (
    "ih1." +
    createHash("sha256")
      .update("ih-session-v1/" + token)
      .digest("hex")
  );
}

function site(req: NextRequest) {
  const host = (req.headers.get("host") || req.nextUrl.host).toLowerCase();
  const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host);
  return { host, loopback, origin: (loopback ? "http://" : "https://") + host };
}

export function sameOrigin(req: NextRequest, requireOrigin = false) {
  const source = req.headers.get("sec-fetch-site");
  if (source && source !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (origin) return origin === site(req).origin;
  // 浏览器的同源 GET / HEAD 通常没有 Origin。
  return (
    !requireOrigin &&
    source === "same-origin" &&
    ["GET", "HEAD"].includes(req.method)
  );
}

export function cookieToken(req: NextRequest) {
  const value = req.cookies.get(
    site(req).loopback ? localCookie : hostCookie,
  )?.value;
  return validToken(value) ? value : null;
}

export function writeSession(
  req: NextRequest,
  res: NextResponse,
  token: string | null,
  admin = false,
) {
  const { host, loopback } = site(req);
  const flags = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: !loopback,
    path: "/",
  };
  const maxAge = token ? 30 * 24 * 3600 : 0;
  res.cookies.set(loopback ? localCookie : hostCookie, token || "", {
    ...flags,
    maxAge,
  });
  // 只有管理员需要跨子域访问原有 Caddy 管理入口。普通账号一并注销旧版父域副本。
  const shared = host === "involutionhell.com" && !!token && admin;
  res.cookies.set("satoken", shared ? token : "", {
    ...flags,
    ...(host === "involutionhell.com" ? { domain: "involutionhell.com" } : {}),
    maxAge: shared ? maxAge : 0,
  });
}

export function sessionError(status: number) {
  return new NextResponse(null, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

// 仅匹配受控的同源 API 和指向自有后端的 rewrite，不将登录凭据加到页面和静态资源。
export function forwardBrowserSession(req: NextRequest) {
  const headers = new Headers(req.headers);
  const fields = ["satoken", "x-satoken"];
  const marked = fields.filter((key) => headers.get(key)?.startsWith("ih1."));
  if (marked.length) {
    if (!sameOrigin(req)) return sessionError(403);
    const token = cookieToken(req);
    if (!token) return sessionError(401);
    const marker = sessionMarker(token);
    for (const name of fields) {
      const value = headers.get(name);
      if (value === null) continue;
      if (!markerPattern.test(value) || value !== marker)
        return sessionError(409);
      // 建议生成只需验证当前浏览器仍是同一会话，无需把凭据交给模型接口。
      if (req.nextUrl.pathname === "/api/suggestions") headers.delete(name);
      else headers.set(name, token);
    }
  }

  // Java 默认也可读取 Cookie。去掉会话副本，避免匿名请求或旧页面意外沿用当前账号。
  const cookies = headers.get("cookie");
  if (cookies) {
    const kept = cookies
      .split(";")
      .map((pair) => pair.trim())
      .filter(
        (pair) =>
          ![hostCookie, localCookie, "satoken"].includes(
            pair.split("=", 1)[0].trim(),
          ),
      );
    if (kept.length) headers.set("cookie", kept.join("; "));
    else headers.delete("cookie");
  }
  return NextResponse.next({ request: { headers } });
}
