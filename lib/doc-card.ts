import { createHash } from "node:crypto";
import type { PageData } from "@/app/types/doc";
import {
  getDocContributorsByDocId,
  getDocContributorsByPath,
} from "./contributors";
import { isDraftOrHidden } from "./doc-entry";
import { getDocLocale } from "./source";
import { SITE_URL } from "./site-url";

export const cardSize = { width: 1200, height: 630 };

export function docCard(page: {
  slugs: string[];
  path: string;
  data: PageData & { title: string };
}) {
  const { title, docId, frontmatter } = page.data;
  if (!page.slugs.length || !title.trim() || isDraftOrHidden(page)) return null;
  // 英文回退页与原文共用中文卡片，保持 canonical、正文语言和图片标记一致。
  const locale = getDocLocale(page.path);
  const entry =
    getDocContributorsByPath(page.path) ??
    getDocContributorsByDocId(docId ?? frontmatter?.docId);
  const contributors = entry?.contributors ?? [];
  const first = contributors[0];
  const author = first?.login
    ? `@${first.login}`
    : first
      ? `#${first.githubId}`
      : "";
  const credit =
    contributors.length > 1 ? `${author} +${contributors.length - 1}` : author;
  // 静态 PNG 可长期缓存，署名变化也必须刷新卡片地址。
  const id = createHash("sha256")
    .update(JSON.stringify([locale, page.slugs, title, credit]))
    .digest("hex");
  const filename = `${id}.png`;
  return {
    filename,
    locale,
    title,
    slugs: page.slugs,
    credit,
    image: {
      url: `${SITE_URL}/og/docs/${filename}`,
      alt: title,
      type: "image/png",
      ...cardSize,
    },
  };
}

export type DocCard = NonNullable<ReturnType<typeof docCard>>;
