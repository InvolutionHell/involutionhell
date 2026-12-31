import {
  findNeighbour,
  flattenTree,
  type PageTree,
} from "fumadocs-core/server";
import type { Locale } from "@/i18n/routing";
import { isDraftOrHidden } from "@/lib/doc-entry";
import { source } from "@/lib/source";

const navigation = new WeakMap<PageTree.Root, PageTree.Root>();

export function getDocNeighbours(locale: Locale, url: string) {
  const tree = source.getPageTree(locale);
  let visible = navigation.get(tree);
  if (!visible) {
    // 跟随请求语言的目录顺序。回退原文仍有本语言路由，外链、隐藏页和重复引用不参与翻篇。
    const routes = new Set(
      source
        .getPages(locale)
        .filter((page) => !isDraftOrHidden(page))
        .map((page) => page.url),
    );
    visible = {
      name: tree.name,
      children: flattenTree(tree.children).filter(
        (item) => !item.external && routes.delete(item.url),
      ),
    };
    navigation.set(tree, visible);
  }
  return findNeighbour(visible, url, { separateRoot: false });
}
