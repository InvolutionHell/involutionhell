import { docRss } from "@/lib/doc-rss";

export const dynamic = "force-static";

export function GET() {
  return docRss("zh");
}
