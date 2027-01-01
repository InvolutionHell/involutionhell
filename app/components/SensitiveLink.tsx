import { useLocale } from "next-intl";
import type { ComponentPropsWithoutRef } from "react";
import { getPathname } from "@/i18n/navigation";

type SensitivePath = "/login" | "/settings" | "/admin";

// 进入敏感页面要替换整个文档，避免公开页已经加载的统计脚本继续运行。
export function useSensitivePath(href: SensitivePath) {
  return getPathname({ href, locale: useLocale() });
}

type Props = Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  href: SensitivePath;
};

export function SensitiveLink({ href, ...props }: Props) {
  const path = useSensitivePath(href);
  return <a {...props} href={path} />;
}
