import { pathToFileURL } from "node:url";

const paths = [
  "/zh",
  "/en",
  "/zh/feed",
  "/en/docs",
  "/zh/editor",
  "/zh/sso/authorize",
  "/en/sso/authorize",
];
const revisionHeader = "X-IH-Revision";
const sha = /^[0-9a-f]{40}$/i;

function allowedOrigin(value) {
  if (/^https:\/\/involutionhell\.com\/?$/.test(value)) {
    return "https://involutionhell.com";
  }
  const local =
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/?$/.exec(value);
  if (!local || Number(local[2]) > 65535) return null;
  // localhost 固定使用回环地址，不经 DNS 解析。
  return `http://${local[1] === "localhost" ? "127.0.0.1" : local[1]}:${local[2]}`;
}

function hasReportOnlyPolicy(headers) {
  const policy = headers.get("Content-Security-Policy-Report-Only");
  if (!policy || policy.includes(",")) return false;
  const rules = new Map();
  for (const directive of policy.split(";")) {
    const [name, ...values] = directive.trim().split(/\s+/);
    if (!name) continue;
    const key = name.toLowerCase();
    if (rules.has(key)) return false;
    rules.set(key, values.join(" "));
  }
  return (
    rules.get("default-src") === "'self'" &&
    rules.get("base-uri") === "'self'" &&
    rules.get("object-src") === "'none'" &&
    rules.get("frame-ancestors") === "'self'" &&
    rules.get("report-to") === "csp" &&
    !rules.has("report-uri") &&
    ["script", "style", "font", "frame", "img", "connect"].every((type) =>
      rules.get(`${type}-src`)?.split(" ").includes("'self'"),
    )
  );
}

function checkHeaders(headers, sso) {
  const failures = [];
  const expected = {
    "X-Frame-Options": sso ? "DENY" : "SAMEORIGIN",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  for (const [name, value] of Object.entries(expected)) {
    if (headers.get(name)?.toLowerCase() !== value.toLowerCase())
      failures.push(name);
  }
  const permissions =
    headers.get("Permissions-Policy")?.replace(/\s/g, "").split(",") ?? [];
  if (
    !["camera=()", "microphone=()", "geolocation=()"].every((rule) =>
      permissions.includes(rule),
    )
  ) {
    failures.push("Permissions-Policy");
  }
  const hsts = headers.get("Strict-Transport-Security") ?? "";
  const maxAge = /^max-age=(\d+)(?:;|$)/i.exec(hsts);
  if (
    !maxAge ||
    Number(maxAge[1]) < 31536000 ||
    /[,]|;\s*max-age=/i.test(hsts)
  ) {
    failures.push("Strict-Transport-Security");
  }
  if (!hasReportOnlyPolicy(headers))
    failures.push("Content-Security-Policy-Report-Only");
  // CDN 可能有独立的网络报告组，只对本站 CSP 报告组检查上传地址。
  if (
    /(?:^|,)\s*csp\s*=/i.test(headers.get("Reporting-Endpoints") ?? "") ||
    /"group"\s*:\s*"csp"/i.test(headers.get("Report-To") ?? "")
  ) {
    failures.push("CSP 报告上传端点");
  }
  const enforced = headers.get("Content-Security-Policy");
  if (
    sso
      ? !/^frame-ancestors\s+'none';?$/i.test(enforced ?? "")
      : enforced !== null
  ) {
    failures.push("Content-Security-Policy");
  }
  return failures;
}

async function verifyPage(origin, path, expected) {
  const signal = AbortSignal.timeout(10_000);
  const options = {
    method: "HEAD",
    credentials: "omit",
    redirect: "manual",
    signal,
  };
  try {
    const url = origin + path;
    let response = await fetch(url, options);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      // 只允许一次同源路径补尾斜线，不跟随站外、登录或带参跳转。
      const location = response.headers.get("location");
      if (!location || new URL(location, url).href !== url + "/") {
        return { path, failures: ["非预期重定向"] };
      }
      response = await fetch(url + "/", options);
    }
    const { headers, status } = response;
    const failures = checkHeaders(headers, path.endsWith("/sso/authorize"));
    if (status !== 200) failures.unshift(`HTTP ${status}`);
    if (!/^text\/html(?:;|$)/i.test(headers.get("content-type") ?? ""))
      failures.push("Content-Type");
    const raw = headers.get(revisionHeader);
    const revision = raw && sha.test(raw) ? raw.toLowerCase() : null;
    if ((raw !== null && !revision) || (expected && revision !== expected))
      failures.push(revisionHeader);
    return { path, failures, revision };
  } catch {
    return { path, failures: [signal.aborted ? "请求超时" : "请求失败"] };
  }
}

export async function verifySecurityHeaders(args, expected) {
  const origin = allowedOrigin(args[0]);
  if (
    args.length !== 1 ||
    !origin ||
    (expected !== undefined && !sha.test(expected))
  ) {
    console.error(
      "用法：node scripts/verify-security-headers.mjs <本地构建地址或 https://involutionhell.com>，IH_EXPECTED_REVISION 如提供须为完整提交号。",
    );
    return 2;
  }
  const results = await Promise.all(
    paths.map((path) => verifyPage(origin, path, expected?.toLowerCase())),
  );
  const versions = new Set();
  for (const { path, failures, revision } of results) {
    console.log(
      `${path}  ${failures.length ? "失败 " + failures.join("、") : "通过"}  ${revision ?? "未标注版本"}`,
    );
    if (revision !== undefined) versions.add(revision);
  }
  if (versions.size > 1) console.error("页面版本不一致");
  return versions.size > 1 || results.some(({ failures }) => failures.length)
    ? 1
    : 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await verifySecurityHeaders(
    process.argv.slice(2),
    process.env.IH_EXPECTED_REVISION,
  );
}
