import { createHash } from "node:crypto";
import { SITE_URL } from "./site-url";

export const cardSize = { width: 1200, height: 630 };

// 平铺的 .png 地址避开 i18n 代理和 LeetCode 旧路径重定向，也不受 slug 编码影响。
export function docCardFilename(
  locale: string,
  slugs: string[],
  title: string,
) {
  const id = createHash("sha256")
    .update(JSON.stringify([locale, slugs, title]))
    .digest("hex");
  return `${id}.png`;
}

export function docCardImage(locale: string, slugs: string[], title: string) {
  return {
    url: `${SITE_URL}/og/docs/${docCardFilename(locale, slugs, title)}`,
    alt: title,
    ...cardSize,
  };
}
