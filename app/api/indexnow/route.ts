// IndexNow 推送接口，使用 Next.js 默认的 Node.js 运行时。

type Payload = {
  url?: string;
  urls?: string[];
  urlList?: string[];
  host?: string;
  engine?: "bing" | "yandex" | "seznam" | "naver" | "hub";
};

// 可选：简单的调用鉴权，避免被他人滥用。到 Vercel 环境变量里设置 INDEXNOW_API_TOKEN。
const REQUIRED_BEARER = process.env.INDEXNOW_API_TOKEN ?? "";

// 你的 IndexNow 验证 key（即 public/{key}.txt 的文件名部分）
const INDEXNOW_KEY =
  process.env.INDEXNOW_KEY ?? process.env.NEXT_PUBLIC_INDEXNOW_KEY ?? "";

function bad(msg: string, status = 400) {
  return new Response(JSON.stringify({ ok: false, error: msg }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function submissionUrls(values: unknown[]) {
  const urls = new Set<string>();
  for (const value of values) {
    if (value === undefined) continue;
    if (typeof value !== "string") return [];
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.protocol !== "http:") return [];
      urls.add(url.href);
    } catch {
      // 清单中有无效地址时整批拒绝，不记录可能带有查询参数的原文。
      return [];
    }
  }
  return [...urls];
}

function getDefaultHostFromReq(req: Request) {
  // 从请求头推断 Host & Protocol（在 Vercel 上可用）
  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const proto = req.headers.get("x-forwarded-proto") ?? "https";
  return { host, proto };
}

function endpointFor(engine?: Payload["engine"]) {
  switch (engine) {
    case "bing":
      return "https://www.bing.com/indexnow";
    case "yandex":
      return "https://yandex.com/indexnow";
    case "seznam":
      return "https://search.seznam.cz/indexnow";
    case "naver":
      return "https://searchadvisor.naver.com/indexnow";
    case "hub":
    default:
      return "https://api.indexnow.org/indexnow"; // 官方 Hub（推荐）
  }
}

async function pushToIndexNow({
  host,
  urlList,
  engine,
  includeHost,
}: {
  host: string;
  urlList: string[];
  engine?: Payload["engine"];
  includeHost: boolean;
}) {
  const keyLocation = `https://${host}/${INDEXNOW_KEY}.txt`;
  const res = await fetch(endpointFor(engine), {
    method: "POST",
    headers: { "content-type": "application/json" },
    // 不把重定向后的普通网页误认成 IndexNow 回执。
    redirect: "manual",
    body: JSON.stringify({ host, key: INDEXNOW_KEY, keyLocation, urlList }),
  }).catch(() => null);

  if (!res) return bad("IndexNow unavailable", 502);

  // 发布工作流按 HTTP 状态判断是否成功。200 表示已提交，202 表示收到后仍待验证。
  if (res.status !== 200 && res.status !== 202) {
    await res.body?.cancel().catch(() => {});
    return Response.json(
      {
        ok: false,
        error: "IndexNow submission failed",
        indexnow: { ok: false, status: res.status },
      },
      { status: res.status >= 400 ? res.status : 502 },
    );
  }

  const body = await res.text().catch(() => "");
  return Response.json(
    {
      ok: true,
      indexnow: { ok: true, status: res.status, body },
      submitted: urlList,
      host: includeHost ? host : undefined,
    },
    { status: res.status },
  );
}

// 便捷：GET ?url=https://your-site/page 也可以触发一次推送
export async function GET(req: Request) {
  if (REQUIRED_BEARER) {
    const auth = req.headers.get("authorization") || "";
    if (!auth.startsWith("Bearer ") || auth.slice(7) !== REQUIRED_BEARER) {
      return bad("Unauthorized", 401);
    }
  }
  if (!INDEXNOW_KEY) return bad("Missing INDEXNOW_KEY env", 500);

  const { host: defaultHost } = getDefaultHostFromReq(req);
  if (!defaultHost) return bad("Cannot infer host from request", 500);

  const urlParam = new URL(req.url).searchParams.get("url") ?? undefined;
  const urls = submissionUrls([urlParam]);
  if (urls.length === 0) return bad("Provide ?url=...", 400);

  return pushToIndexNow({
    host: defaultHost,
    urlList: urls,
    includeHost: false,
  });
}

// 推荐：POST 更灵活，支持批量
export async function POST(req: Request) {
  if (REQUIRED_BEARER) {
    const auth = req.headers.get("authorization") || "";
    if (!auth.startsWith("Bearer ") || auth.slice(7) !== REQUIRED_BEARER) {
      return bad("Unauthorized", 401);
    }
  }
  if (!INDEXNOW_KEY) return bad("Missing INDEXNOW_KEY env", 500);

  let body: Payload;
  try {
    body = await req.json();
  } catch {
    return bad("Invalid JSON");
  }
  // 展开清单前核对输入，避免把格式错误的请求报为服务器错误或只提交其中一部分。
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    (body.host !== undefined && typeof body.host !== "string") ||
    (body.urls !== undefined && !Array.isArray(body.urls)) ||
    (body.urlList !== undefined && !Array.isArray(body.urlList))
  ) {
    return bad("Invalid IndexNow payload");
  }

  const { host: inferredHost } = getDefaultHostFromReq(req);
  const host = (body.host || inferredHost || "").replace(/^https?:\/\//, "");
  if (!host) return bad("Cannot infer host; pass { host }", 400);

  const urls = submissionUrls([
    body.url,
    ...(body.urls || []),
    ...(body.urlList || []),
  ]);
  if (urls.length === 0) return bad("Provide { url } or { urls/urlList }", 400);

  return pushToIndexNow({
    host,
    urlList: urls,
    engine: body.engine,
    includeHost: true,
  });
}
