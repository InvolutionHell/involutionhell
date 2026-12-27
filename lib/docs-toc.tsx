import type { TableOfContents } from "fumadocs-core/server";
import { isValidElement, type ReactNode } from "react";

function hasSectionNumber(title: ReactNode): boolean {
  if (Array.isArray(title)) return hasSectionNumber(title[0]);
  if (isValidElement<{ children?: ReactNode }>(title)) {
    return hasSectionNumber(title.props.children);
  }
  return (
    typeof title === "string" &&
    /^\s*(?:\d+[.．、]|[一二三四五六七八九十百]+、)/.test(title)
  );
}

export function formatDocsToc(toc: TableOfContents): TableOfContents {
  if (toc.every((item) => item.depth === toc[0].depth)) return toc;

  const autoNumber = !toc.some((item) => hasSectionNumber(item.title));
  const path: { depth: number; index: number }[] = [];

  return toc.map((item) => {
    let index = 1;
    while (path.length && path[path.length - 1].depth >= item.depth) {
      index = path.pop()!.index + 1;
    }
    path.push({ depth: item.depth, index });
    const topLevel = path.length === 1;
    return {
      ...item,
      title: (
        <span className={topLevel ? "font-semibold" : undefined}>
          {autoNumber && (
            <span
              aria-hidden="true"
              className="me-1.5 whitespace-nowrap tabular-nums"
            >
              {path.map((part) => part.index).join(".")}
            </span>
          )}
          {item.title}
        </span>
      ),
    };
  });
}
