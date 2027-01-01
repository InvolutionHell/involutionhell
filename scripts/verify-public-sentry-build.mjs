import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// 只核对编译产物，不访问监控平台。源码映射和服务端代码不能代替浏览器入口。
function containsDsn(directory, dsn) {
  return readdirSync(directory, { withFileTypes: true }).some((entry) => {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) return containsDsn(file, dsn);
    if (!entry.isFile() || !entry.name.endsWith(".js")) return false;
    const source = readFileSync(file);
    // 完整匹配打包后的字符串，避免把项目 345 误认为项目 34。
    return (
      source.includes(JSON.stringify(dsn)) || source.includes("'" + dsn + "'")
    );
  });
}

function allowsReporting(headers, origin) {
  const policies = headers
    .filter(({ source }) => source === "/:path*")
    .flatMap((rule) => rule.headers)
    .filter(({ key }) =>
      /^content-security-policy(?:-report-only)?$/i.test(key),
    );
  // 授权页的防嵌入策略与全站 connect-src 分开核对。
  return (
    policies.length > 0 &&
    policies.every(({ value }) => {
      const directive = value
        .split(";")
        .map((part) => part.trim().split(/\s+/))
        .find(([name]) => name.toLowerCase() === "connect-src");
      return directive?.slice(1).includes(origin);
    })
  );
}

try {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  const manifest = JSON.parse(
    readFileSync(".next/routes-manifest.json", "utf8"),
  );
  if (
    !dsn ||
    !allowsReporting(manifest.headers, new URL(dsn).origin) ||
    !containsDsn(".next/static/chunks", dsn)
  ) {
    throw new Error();
  }
  console.log("浏览器构建与 CSP 均包含预期监控配置。");
} catch {
  // 无效地址及损坏的清单可能包含敏感配置，不把异常原文写入构建日志。
  console.error("无法确认浏览器构建和 CSP 中的 Sentry 公开地址。");
  process.exitCode = 1;
}
