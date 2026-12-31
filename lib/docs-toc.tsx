import type { TableOfContents } from "fumadocs-core/server";
import { isValidElement, type ReactNode } from "react";

function titleText(title: ReactNode): string {
  if (Array.isArray(title)) return title.map(titleText).join("");
  if (isValidElement<{ children?: ReactNode }>(title)) {
    return titleText(title.props.children);
  }
  return typeof title === "string" || typeof title === "number"
    ? String(title)
    : "";
}

function hasSectionNumber(title: ReactNode): boolean {
  return /^\s*(?:[（(]?[\d一二三四五六七八九十百]+[.．、）)]|第[\d一二三四五六七八九十百]+(?:章|节|篇|部分))/.test(
    titleText(title),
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
