import fs from "node:fs";
import path from "node:path";

// Exact missing zh LeetCode aliases observed in GSC and checked against the
// public sitemap on 2026-12-31. Prefer the equivalent published zh problem,
// otherwise use a temporary redirect to the corresponding English document.
// No number-only matching: unknown, malformed and valid other paths stay put.
const LEETCODE_PATH = "/docs/career/interview-prep/leetcode/";
const chineseAliases = {
  "1004-max-consecutive-ones-iii": "1004_translated",
  "121-best-time-to-buy-and-sell-stock":
    "121-mai-mai-gu-piao-de-zui-jia-shi-qi-translated",
  "1333-filter-restaurants-by-vegan-friendly-price-and-distance":
    "1333-can-ting-guo-l-qi-translated",
  "146-lru-cache": "146lru-huan-cun-translated",
  "1664-ways-to-make-a-fair-array":
    "1664-sheng-cheng-ping-heng-shu-zu-de-fang-an-shu-translated",
  "1825-mk-average": "1825-qiu-chu-mk-ping-jun-zhi-translated",
  "1828-queries-on-number-of-points-inside-a-circle":
    "1828-tong-ji-yi-ge-yuan-zhong-dian-de-shu-mu-translated",
  "213-house-robber-ii": "213-da-jia-jie-she-iitranslated",
  "219-contains-duplicate-ii": "219_translated",
  "2293-min-max-game": "2293_translated",
  "2299-strong-password-checker-ii":
    "2299-qiang-mi-ma-jian-yan-qi-iitranslated",
  "2309-greatest-english-letter-in-upper-and-lower-case":
    "2309-jian-ju-da-xiao-xie-de-zui-hao-ying-wen-zi-mu-translated",
  "2490-circular-sentence": "2490-hui-huan-ju-translated",
  "2562-find-the-array-concatenation-value":
    "2562-zhao-chu-shu-zu-de-chuan-lian-zhi-translated",
  "2582-pass-the-pillow": "2582-di-zhen-tou-translated",
  "76-minimum-window-substring": "76-zui-xiao-fu-gai-zi-chuan-translated",
  "80-remove-duplicates-from-sorted-array-ii": "80_translated",
};
const englishFallbacks = [
  "1234-replace-substring-for-balanced-string",
  "142-linked-list-cycle-ii",
  "1653-minimum-deletions-to-make-string-balanced",
  "2335-minimum-amount-of-time-to-fill-cups",
  "2341-maximum-number-of-pairs-in-array",
  "2639-find-column-width-of-grid",
  "2679-sum-in-a-matrix",
  "2894-divisible-and-non-divisible-sums-difference",
  "2894-fen-lei-qiu-he-bing-zuo-cha",
  "3072-distribute-elements-into-two-arrays-ii",
  "345-reverse-vowels-of-a-string",
  "538-convert-bst-to-greater-sum-tree",
  "6323-distribute-money-to-maximum-children",
  "994-rotting-oranges",
  "brief-alternate-homework-help",
  "sword-offer-ii-021-remove-nth-node-from-end-of-list",
];

// Don't shadow a newly published translation using the conventional same
// ASCII slug. Draft files also disable the alias conservatively.
function hasChineseSource(leetcodeDir, slug) {
  return [".md", ".mdx", ".zh.md", ".zh.mdx"].some((suffix) =>
    fs.existsSync(path.join(leetcodeDir, slug + suffix)),
  );
}

/**
 * @param {string} projectRoot
 * @returns {{source: string, destination: string, statusCode: 301 | 302}[]}
 */
export function getLegacyLeetcodeRedirects(projectRoot) {
  const leetcodeDir = path.join(projectRoot, "content", LEETCODE_PATH);
  const sameLanguage = Object.entries(chineseAliases)
    .filter(([source]) => !hasChineseSource(leetcodeDir, source))
    .map(([source, destination]) => ({
      source: "/zh" + LEETCODE_PATH + source,
      destination: "/zh" + LEETCODE_PATH + destination,
      statusCode: 301,
    }));
  const fallback = englishFallbacks
    .filter((source) => !hasChineseSource(leetcodeDir, source))
    .map((source) => ({
      source: "/zh" + LEETCODE_PATH + source,
      destination: "/en" + LEETCODE_PATH + source,
      // Future Chinese translation must be allowed to claim this URL.
      statusCode: 302,
    }));
  return [...sameLanguage, ...fallback];
}

// Exact obsolete documentation routes whose replacement title and self
// canonical were verified on the public site. Index aliases are the same
// directory page; only explicit topic landing pages are mapped.
const movedDocs = [
  [
    "/en/docs/learn/cs/data-structures/linked-list/index",
    "/en/docs/learn/cs/data-structures/linked-list",
  ],
  [
    "/en/docs/learn/ai/multimodal/qwenvl/index",
    "/en/docs/learn/ai/multimodal/qwenvl",
  ],
  [
    "/en/docs/learn/ai/multimodal/courses/index",
    "/en/docs/learn/ai/multimodal/courses",
  ],
  [
    "/en/docs/learn/ai/llm-basics/deep-learning/index",
    "/en/docs/learn/ai/llm-basics/deep-learning",
  ],
  [
    "/en/docs/learn/cs/data-structures/linked-list/singly-linked-list",
    "/en/docs/learn/cs/data-structures/linked-list/01-singly-linked-list",
  ],
  [
    "/docs/computer-science/cpp_backend/Handwritten_pool_components/2_Handwritten_mempool1",
    "/zh/docs/learn/cs/cpp-backend/handwritten-pool-components/2-handwritten-mempool1",
  ],
  [
    "/zh/docs/learn/cs/cpp_backend/Handwritten_pool_components/2_Handwritten_mempool1",
    "/zh/docs/learn/cs/cpp-backend/handwritten-pool-components/2-handwritten-mempool1",
  ],
  [
    "/zh/docs/learn/ai/foundation-models/rag",
    "/zh/docs/learn/ai/foundation-models/rag/rag",
  ],
  [
    "/en/docs/learn/ai/recommender-systems",
    "/en/docs/learn/ai/recommender-systems/recommender-roadmap",
  ],
  [
    "/zh/docs/learn/cs/data-structures/linked-list/index",
    "/zh/docs/learn/cs/data-structures/linked-list",
  ],
  [
    "/zh/docs/learn/ai/multimodal/qwenvl/index",
    "/zh/docs/learn/ai/multimodal/qwenvl",
  ],
  [
    "/zh/docs/learn/ai/multimodal/courses/index",
    "/zh/docs/learn/ai/multimodal/courses",
  ],
  [
    "/zh/docs/learn/ai/llm-basics/deep-learning/index",
    "/zh/docs/learn/ai/llm-basics/deep-learning",
  ],
  [
    "/zh/docs/learn/ai/Multi-agents-system-on-Code-Translation",
    "/zh/docs/learn/ai/Multi-agents-system-on-Code-Translation/code-translation-intro",
  ],
  [
    "/en/docs/learn/ai/Multi-agents-system-on-Code-Translation",
    "/en/docs/learn/ai/Multi-agents-system-on-Code-Translation/code-translation-intro",
  ],
  [
    "/zh/docs/learn/ai/generative-todo",
    "/zh/docs/learn/ai/generative-todo/generative-models-plan",
  ],
  [
    "/zh/docs/learn/ai/reinforcement-learning",
    "/zh/docs/learn/ai/reinforcement-learning/reinforcement-learning-overview",
  ],
  [
    "/zh/docs/learn/ai/compute-platforms",
    "/zh/docs/learn/ai/compute-platforms/compute-platforms-handbook",
  ],
  [
    "/en/docs/learn/ai/compute-platforms",
    "/en/docs/learn/ai/compute-platforms/compute-platforms-handbook",
  ],
  [
    "/zh/docs/learn/ai/ai-math-basics",
    "/zh/docs/learn/ai/ai-math-basics/math-foundations",
  ],
  [
    "/zh/docs/learn/ai/multimodal",
    "/zh/docs/learn/ai/multimodal/multimodal-overview",
  ],
  [
    "/zh/docs/learn/cs/data-structures/linked-list/singly-linked-list",
    "/zh/docs/learn/cs/data-structures/linked-list/01-singly-linked-list",
  ],
];

// These two exact duplicate paths are intentionally excluded from the new-doc
// guard: #419 suppresses the old source entries (same docId/abbrlink as the
// lowercase publication), while retaining the original content files.
// Match the URL's literal percent-encoded spaces, not a decoded or wildcard
// pattern; leave every unrelated filename and locale untouched.
const duplicateCountingStars = ["en", "zh"].map((locale) => ({
  source:
    "/" +
    locale +
    LEETCODE_PATH +
    "Counting%20Stars-Inter-Uni%20Programming%20Contest",
  destination:
    "/" +
    locale +
    LEETCODE_PATH +
    "counting-stars-inter-uni-programming-contest",
  statusCode: 301,
}));

function hasNewDocsSource(projectRoot, source) {
  const parts = source.split("/").filter(Boolean);
  const locale = ["zh", "en"].includes(parts[0]) ? parts.shift() : "zh";
  const segments = parts;
  const base = path.join(projectRoot, "content", ...segments);
  // /index is Fumadocs's conventional filename for the parent URL, not
  // itself a published path; allow the alias to its parent even if the file exists.
  const roots = source.endsWith("/index")
    ? [path.join(base, "index")]
    : [base, path.join(base, "index")];
  const suffixes =
    locale === "zh"
      ? [".md", ".mdx", ".zh.md", ".zh.mdx"]
      : [".en.md", ".en.mdx", ".md", ".mdx"];
  return roots.some((root) =>
    suffixes.some((suffix) => fs.existsSync(root + suffix)),
  );
}

/**
 * @param {string} projectRoot
 * @returns {{source: string, destination: string, statusCode: 301 | 302}[]}
 */
export function getLegacyDocRedirects(projectRoot) {
  return [
    ...getLegacyLeetcodeRedirects(projectRoot),
    ...duplicateCountingStars,
    ...movedDocs
      .filter(([source]) => !hasNewDocsSource(projectRoot, source))
      .map(([source, destination]) => ({
        source,
        destination,
        statusCode: 301,
      })),
  ];
}
