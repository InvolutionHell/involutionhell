"use client";

import { useTranslations } from "next-intl";

// 加载边界没有路由参数。使用外层语言提供器，避免依赖脚本更新文档的 lang 属性。
export function LoadingStatus({
  target,
  className = "sr-only",
}: {
  target: "feed" | "rank" | "profile" | "repos" | "hotDocs";
  className?: string;
}) {
  const t = useTranslations("loading");
  return (
    <span role="status" className={className}>
      {t(target)}
    </span>
  );
}
