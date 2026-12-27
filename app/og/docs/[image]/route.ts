import { source } from "@/lib/source";
import { docCardFilename } from "@/lib/doc-card";
import { renderDocCard } from "../card";

export const dynamic = "force-static";
export const dynamicParams = false;

// [...slug] 必须是路由末段。独立的图片路由只接受文档 SSG 列表中的文件名。
const cards = new Map(
  source.getLanguages().flatMap(({ language: locale, pages }) =>
    pages.map((page) => {
      const image = docCardFilename(locale, page.slugs, page.data.title);
      return [image, { locale, page }] as const;
    }),
  ),
);

export function generateStaticParams() {
  return Array.from(cards.keys(), (image) => ({ image }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ image: string }> },
) {
  const card = cards.get((await params).image);
  if (!card) return new Response(null, { status: 404 });
  return renderDocCard(card.locale, card.page);
}
