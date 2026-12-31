import { NextResponse, type NextRequest } from "next/server";
import {
  cookieToken,
  sameOrigin,
  sessionError,
  sessionMarker,
  validToken,
  writeSession,
} from "@/lib/browser-session-server";

const noStore = { "Cache-Control": "private, no-store" };

async function backend(token: string, logout = false) {
  const base = process.env.BACKEND_URL;
  if (!base) throw new Error("未配置登录服务");
  return fetch(new URL(logout ? "/auth/logout" : "/auth/me", base), {
    method: logout ? "POST" : "GET",
    headers: { satoken: token },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req, true) || req.headers.get("x-ih-session") !== "1")
    return sessionError(403);
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return sessionError(415);
  if (Number(req.headers.get("content-length")) > 4096)
    return sessionError(413);
  const body = await req.json().catch(() => null);
  if (!body || !["exchange", "current", "logout"].includes(body.action))
    return sessionError(400);
  const exchange = body.action === "exchange";
  const token = exchange ? body.token : cookieToken(req);
  if (!validToken(token)) return sessionError(401);
  const marker = sessionMarker(token);
  if (
    !exchange &&
    !(body.action === "current" && body.marker === null) &&
    body.marker !== marker
  )
    return sessionError(409);

  if (body.action === "logout") {
    // 后端短暂不可用时，本机仍应删除 Cookie。旧标签页不得注销新账号。
    try {
      await backend(token, true);
    } catch {
      console.warn("会话注销服务暂不可用，本机登录状态已清理");
    }
    const res = new NextResponse(null, { status: 204, headers: noStore });
    writeSession(req, res, null);
    return res;
  }

  try {
    const result = await backend(token);
    if ([401, 403].includes(result.status)) return sessionError(401);
    if (!result.ok) return sessionError(503);
    const payload = await result.json();
    const profile = payload?.data;
    if (
      profile?.enabled === false ||
      payload?.code === 401 ||
      payload?.code === 403
    )
      return sessionError(401);
    // 返回格式异常不能证明用户已经退出，旧版会话仍要能重试迁移。
    if (
      !Number.isSafeInteger(profile?.id) ||
      typeof profile.username !== "string"
    )
      return sessionError(503);
    // 仅返回前端需要的 UserView 字段，绝不透传后端响应、令牌或 Set-Cookie。
    const { id, username, displayName, enabled, avatarUrl, email, githubId } =
      profile;
    const roles = Array.isArray(profile.roles) ? profile.roles : [];
    const permissions = Array.isArray(profile.permissions)
      ? profile.permissions
      : [];
    const user = {
      id,
      username,
      displayName,
      enabled,
      roles,
      permissions,
      avatarUrl,
      email,
      githubId,
    };
    const res = NextResponse.json({ marker, user }, { headers: noStore });
    if (exchange) writeSession(req, res, token, roles.includes("admin"));
    return res;
  } catch {
    return sessionError(503);
  }
}
