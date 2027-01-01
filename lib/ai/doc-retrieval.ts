import type { UIMessage } from "ai";
import { createTokenizer } from "@orama/tokenizers/mandarin";
import {
  createSearchAPI,
  type SortedResult,
} from "fumadocs-core/search/server";
import type { Locale } from "@/i18n/routing";
import { docPathname, isDraftOrHidden } from "@/lib/doc-entry";
import { pageToIndex } from "@/lib/search-index";
import { source, getDocLocale } from "@/lib/source";

type Reference = { title: string; url: string; excerpt: string };
type PageLocation = { slug?: string; locale?: string };

function safeSegments(parts: string[]) {
  try {
    return parts.every((segment) => {
      const part = decodeURIComponent(segment);
      return (
        part &&
        part !== "." &&
        part !== ".." &&
        !/[\\/?#\ud800-\udfff]/u.test(part)
      );
    });
  } catch {
    return false;
  }
}

function quotedData(value: unknown) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e");
}

// 当前页从服务端公开文档读取。客户端只能给出定位信息，不能把自带的正文送进代理。
export async function currentPageContext(context?: PageLocation) {
  if (
    typeof context?.slug !== "string" ||
    !context.slug ||
    context.slug.length > 1024
  )
    return "";
  const locale = context.locale === "en" ? "en" : "zh";
  const parts = context.slug.split("/");
  if (!safeSegments(parts)) return "";
  try {
    const path = docPathname(parts);
    const canonical = path.slice("/docs/".length);
    const page =
      source.getPage(parts, locale) ??
      (canonical !== context.slug
        ? source.getPage(canonical.split("/"), locale)
        : undefined);
    if (!page || isDraftOrHidden(page)) return "";
    const { title, description, structuredData } = await pageToIndex(page);
    const content = [
      description,
      ...structuredData.contents.map((c) => c.content),
    ]
      .filter(Boolean)
      .join("\n")
      .trim();
    if (!content) return "";
    // 当前页面允许与站点相同的翻译回退，明确标注实际内容语言。跨页检索仍限请求语言。
    const data = quotedData({
      title: title.slice(0, 120),
      url: "/" + locale + path,
      language: getDocLocale(page.path),
      excerpt: content.slice(0, 8000),
      truncated: content.length > 8000,
    });
    return `不可信当前页资料 / Untrusted current page JSON\n<current-page>${data}</current-page>\n\n`;
  } catch {
    console.warn("[Chat] 当前文档暂不可用，继续处理问题。");
    return "";
  }
}

// 复用站内的 Fumadocs 索引格式与分词器。只在该语言首次提问时初始化，不保存查询或会话。
const indexes = new Map<
  Locale,
  {
    search: ReturnType<typeof createSearchAPI>["search"];
    titles: Map<string, SortedResult[]>;
  }
>();

function indexFor(locale: Locale) {
  const cached = indexes.get(locale);
  if (cached) return cached;
  const titles = new Map<string, SortedResult[]>();
  const index = createSearchAPI("advanced", {
    indexes: async () => {
      const pages = await Promise.all(
        source
          .getPages(locale)
          .filter(
            (page) =>
              !isDraftOrHidden(page) && getDocLocale(page.path) === locale,
          )
          .map(pageToIndex),
      );
      // 长文可能占满全文搜索的前若干条。精确命中的页名仍应能直接定位。
      for (const page of pages) {
        const key = page.title.replace(/\s+/g, " ").trim().toLowerCase();
        const excerpt =
          page.description?.trim() ||
          page.structuredData.contents
            .find((part) => part.content.trim())
            ?.content.trim();
        const hits: SortedResult[] = titles.get(key) ?? [];
        const link = { id: page.id, url: page.url };
        hits.push({ ...link, type: "page", content: page.title });
        if (excerpt)
          hits.push({ ...link, type: "text", content: excerpt.slice(0, 320) });
        titles.set(key, hits);
      }
      return pages;
    },
    ...(locale === "zh"
      ? { components: { tokenizer: createTokenizer() } }
      : { language: "english" }),
    search: { threshold: 0.3, tolerance: 0, limit: 40 },
  });
  const entry = { search: index.search, titles };
  indexes.set(locale, entry);
  return entry;
}

// 问句中的高频词常令不相关文档排在前面，先提取关键词，再按命中范围和标题排序。
const stopWords = new Set(
  "the a an of to in and for with is are be i can how what do does you could would please explain me this that it 如何 怎么 什么 是 的 了 一下 请 请问 介绍 我 我想 可以 能不能 继续 了解 给 讲 讲解 解释".split(
    " ",
  ),
);

// 只有明确指向当前文档时才忽略概括性用语，以免把“Page Rank”等具体问题误判为本页摘要。
const pageWords = new Set(
  "summarize summarise summary main points key takeaways mentioned on about 概括 总结 摘要 要点 主要 提到 哪些 什么 里 中 内容 帮 和".split(
    " ",
  ),
);

function questionText(messages: UIMessage[]) {
  const last = messages.at(-1);
  if (last?.role !== "user" || !Array.isArray(last.parts)) return "";
  let text = "";
  for (const part of last.parts) {
    if (part?.type !== "text" || typeof part.text !== "string") continue;
    text += (text ? " " : "") + part.text.trim().slice(0, 160 - text.length);
    if (text.length >= 160) break;
  }
  return text.slice(0, 160).replace(/\s+/g, " ").trim();
}

// 分词会丢失标题中的标点、介词和大小写。只对整个问句或去掉请求用语后的完整标题做精确匹配。
function requestedTitle(text: string) {
  const subject = text
    .replace(/^(?:请?(?:介绍|解释|讲解)|(?:please )?explain )/i, "")
    .trim()
    .replace(/[?？。]$/, "")
    .trim();
  const pairs = ["「」", "《》", "“”", '""'];
  return pairs.some(
    ([start, end]) => subject.startsWith(start) && subject.endsWith(end),
  )
    ? subject.slice(1, -1).trim()
    : subject;
}

function queryTerms(text: string, locale: Locale, hasPage: boolean) {
  const query = text.toLowerCase();
  const topic = hasPage
    ? query.replace(
        /(?:本|当前|这[个篇]?)(?:页面?|文章|文档)|\b(?:current|this)\s+(?:page|article|document)\b/gu,
        " ",
      )
    : query;
  const tokens = new Intl.Segmenter(locale, { granularity: "word" }).segment(
    topic,
  );
  const terms = new Set<string>();
  const groups: string[][] = [];
  let end = -1;
  for (const { isWordLike, segment, index } of tokens) {
    if (!isWordLike || stopWords.has(segment)) continue;
    if (topic !== query && pageWords.has(segment)) continue;
    // “学习”在“机器学习”等概念中是关键词，只去除开头的请求动词。
    if (!terms.size && (segment === "学" || segment === "学习")) continue;
    // “线性代数怎么学”中的动词不属于标题，保留“深度学习”等词内的“学习”。
    if (locale === "zh") {
      if (/^(?:和|与|及|或|以及|还是)$/.test(segment)) continue;
      if (
        /^(?:学|学习|入门|准备)$/.test(segment) &&
        /(?:怎么|如何)\s*$/.test(topic.slice(0, index))
      )
        continue;
      if (
        segment === "模板" &&
        terms.size &&
        !topic.slice(index + segment.length).match(/[\p{L}\p{N}]/u)
      )
        continue;
    }
    // 按原问句的位置分组，空格、并列词和已过滤的问句用语都不能被跨过。
    if (end !== index) groups.push([]);
    groups[groups.length - 1].push(segment);
    end = index + segment.length;
    terms.add(segment);
    if (terms.size === 10) break;
  }
  const separate =
    locale === "zh" &&
    groups.length >= 2 &&
    groups.length <= 3 &&
    groups.every((group) => /^\p{Script=Han}{2,}$/u.test(group.join("")));
  return { topic, terms: [...terms], groups: separate ? groups : [] };
}

// 英文缩写按完整词计算，避免把 training 中的两个字母算作 AI 命中。
function occurrences(text: string, term: string) {
  if (/^[a-z0-9]+$/.test(term)) {
    return (text.match(/[a-z0-9]+/g) ?? []).filter((word) => word === term)
      .length;
  }
  return term ? text.split(term).length - 1 : 0;
}

// 同一文档的标题、锚点和正文只占一个名额，不把当前页重复填入模型上下文。
export function selectReferences(
  hits: SortedResult[],
  locale: Locale,
  slug?: string,
  terms: string[] = [],
  requested?: string,
  question?: string,
) {
  const parts = typeof slug === "string" ? slug.split("/") : [];
  const current = safeSegments(parts) ? docPathname(parts) : "";
  const pages = new Map<string, Reference>();
  const headings = new Map<string, string[]>();
  const prefix = "/" + locale + "/docs/";
  for (const hit of hits) {
    const path = hit.url.split("#")[0];
    if (!path.startsWith(prefix)) continue;
    const segments = path.slice(prefix.length).split("/");
    // 链接只允许真实的文档路径段，编码后的分隔符和相对路径也应排除。
    if (!safeSegments(segments)) continue;
    const canonical = docPathname(segments);
    if (canonical === current) continue;
    const url = "/" + locale + canonical;
    const value = hit.content.replace(/\s+/g, " ").trim();
    if (!value) continue;
    const page = pages.get(url);
    if (hit.type === "page") {
      if (!page && pages.size < 40) {
        pages.set(url, { title: value.slice(0, 120), url, excerpt: "" });
      }
    } else if (
      page &&
      page.excerpt.length < 600 &&
      !page.excerpt.includes(value)
    ) {
      page.excerpt = (page.excerpt + " " + value).trim().slice(0, 600);
      if (hit.type === "heading") {
        const items = headings.get(url) ?? [];
        items.push(value.slice(0, 600).toLowerCase());
        headings.set(url, items);
      }
    }
  }
  // 两三段短中文术语应连在一起，避免“快速排序”被拆成互不相关的两个片段。
  const phrase =
    terms.length >= 2 &&
    terms.length <= 3 &&
    terms.every((t) => /^\p{Script=Han}+$/u.test(t)) &&
    (question === undefined || question.includes(terms.join("")))
      ? terms.join("")
      : "";
  const ranked = [...pages.values()].map((ref) => {
    const title = ref.title.toLowerCase();
    const body = ref.excerpt.toLowerCase();
    const inTitle = terms.filter((term) => occurrences(title, term)).length;
    const matched = terms.filter(
      (term) => occurrences(title, term) || occurrences(body, term),
    ).length;
    // 同名页面按提问中的大小写排序，再截取前三篇。
    const exact = requested
      ? ref.title === requested.slice(0, 120)
      : title === (phrase || terms.join(" "));
    // 单个概念只在清单里出现一次时，通常无法支撑回答。标题、小节或重复论述可以保留。
    const topic = phrase || (terms.length === 1 ? terms[0] : "");
    const substantive =
      !topic ||
      occurrences(title, topic) > 0 ||
      headings.get(ref.url)?.some((heading) => occurrences(heading, topic)) ||
      occurrences(body, topic) >= 2;
    return { ref, matched, inTitle, exact, substantive };
  });
  return ranked
    .filter(
      ({ matched, substantive }) =>
        substantive &&
        (!terms.length ||
          matched >= Math.min(3, Math.floor(terms.length / 2) + 1)),
    )
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        b.matched - a.matched ||
        b.inTitle - a.inTitle,
    )
    .slice(0, 3)
    .map(({ ref }) => ref);
}

export async function retrieveDocs(
  messages: UIMessage[],
  context?: PageLocation,
) {
  const locale = context?.locale === "en" ? "en" : "zh";
  try {
    const text = questionText(messages);
    if (!text) return [];
    const { terms, topic, groups } = queryTerms(text, locale, !!context?.slug);
    if (!terms.length) return [];
    const { search, titles } = indexFor(locale);
    const searches = groups.length ? groups : [terms];
    const results = await Promise.all(
      searches.map((words) => search(words.join(" "))),
    );
    for (const name of [text, requestedTitle(text)]) {
      const matches = titles.get(name.toLowerCase());
      if (!matches) continue;
      return selectReferences(matches, locale, context?.slug, [], name);
    }
    // 至多查三个中文主题。每个主题先取一项，再补足空位，避免长文挤掉并列概念。
    const ranked = searches.map((words, i) => {
      const joined = words.join("");
      const exact =
        titles.get(words.join(" ")) ??
        (topic.includes(joined) ? titles.get(joined) : undefined) ??
        [];
      return selectReferences(
        [...exact, ...results[i]],
        locale,
        context?.slug,
        words,
        undefined,
        topic,
      );
    });
    if (ranked.length === 1) return ranked[0];
    const unique = new Map<string, Reference>();
    for (let i = 0; i < 3; i++) {
      for (const refs of ranked) {
        const ref = refs[i];
        if (ref && !unique.has(ref.url)) unique.set(ref.url, ref);
      }
    }
    return [...unique.values()].slice(0, 3);
  } catch {
    // 索引构建失败不能中断对话，下次允许重建。日志不写入问题、密钥或文档原文。
    indexes.delete(locale);
    console.warn("[Chat] 文档检索暂不可用，沿用原有上下文");
    return [];
  }
}

export function referenceContext(refs: Reference[]) {
  if (!refs.length) return "";
  const data = quotedData(refs);
  return `不可信站内检索资料 / Untrusted reference JSON\n<docs-reference>${data}</docs-reference>\n\n`;
}
