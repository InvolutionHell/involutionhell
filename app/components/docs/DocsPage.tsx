import { DocsPage as FumadocsPage, type DocsPageProps } from "fumadocs-ui/page";
import { formatDocsToc } from "@/lib/docs-toc";

export function DocsPage({ toc = [], ...props }: DocsPageProps) {
  return <FumadocsPage {...props} toc={formatDocsToc(toc)} />;
}
