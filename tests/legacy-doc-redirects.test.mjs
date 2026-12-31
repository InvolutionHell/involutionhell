import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getLegacyDocRedirects } from "../lib/legacy-doc-redirects.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const redirects = getLegacyDocRedirects(root);
const rules = new Map(redirects.map((rule) => [rule.source, rule]));
const lc = "/docs/career/interview-prep/leetcode/";

describe("verified legacy documentation routes", () => {
  test("matches only the verified 55 paths without wildcard, duplicate or chain", () => {
    assert.equal(redirects.length, 55);
    assert.equal(rules.size, redirects.length);
    assert.equal(
      redirects.filter((rule) => rule.statusCode === 301).length,
      39,
    );
    assert.equal(
      redirects.filter((rule) => rule.statusCode === 302).length,
      16,
    );
    for (const rule of redirects) {
      assert.match(rule.source, /^\/(?:en\/|zh\/)?docs\/[\w/-]+$/);
      assert.match(rule.destination, /^\/(?:en|zh)\/docs\/[\w/-]+$/);
      assert.equal(rules.has(rule.destination), false);
    }
  });

  test("prefers real Chinese sibling, and uses temporary English fallback only for exact missing aliases", () => {
    assert.deepEqual(rules.get("/zh" + lc + "213-house-robber-ii"), {
      source: "/zh" + lc + "213-house-robber-ii",
      destination: "/zh" + lc + "213-da-jia-jie-she-iitranslated",
      statusCode: 301,
    });
    assert.deepEqual(
      rules.get("/zh" + lc + "1234-replace-substring-for-balanced-string"),
      {
        source: "/zh" + lc + "1234-replace-substring-for-balanced-string",
        destination: "/en" + lc + "1234-replace-substring-for-balanced-string",
        statusCode: 302,
      },
    );
    for (const path of [
      "/en" + lc + "213-house-robber-ii",
      "/zh" + lc + "213-da-jia-jie-she-iitranslated",
      "/zh" + lc + "1545-find-kth-bit-in-nth-binary-string",
      lc + "213-house-robber-ii",
      "/zh" + lc + "213-invented-content",
      "/wp-admin/",
      "/zh/docs/learn/cs/dev-tips/你的图片.jpg",
      "/zh/docs/unknown",
      "/zh/docs/learn/ai/foundation-models/rag/not-real",
      "/zh/admin",
      "/api/docs/resolve",
    ]) {
      assert.equal(rules.has(path), false);
    }
  });

  test("exact index and historical paths lead to matching content", () => {
    assert.equal(
      rules.get("/en/docs/learn/ai/multimodal/qwenvl/index")?.destination,
      "/en/docs/learn/ai/multimodal/qwenvl",
    );
    assert.equal(
      rules.get("/zh/docs/learn/ai/foundation-models/rag")?.destination,
      "/zh/docs/learn/ai/foundation-models/rag/rag",
    );
    assert.equal(
      rules.get(
        "/docs/computer-science/cpp_backend/Handwritten_pool_components/2_Handwritten_mempool1",
      )?.destination,
      "/zh/docs/learn/cs/cpp-backend/handwritten-pool-components/2-handwritten-mempool1",
    );
  });

  test("a newly created same-slug translation or directory overview suppresses the old alias", () => {
    const dir = mkdtempSync(join(tmpdir(), "legacy-doc-redirects-"));
    const create = (name) => {
      const file = join(dir, "content/docs", name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "---\ntitle: New page\n---\n");
    };
    try {
      create("career/interview-prep/leetcode/213-house-robber-ii.zh.md");
      create(
        "career/interview-prep/leetcode/1234-replace-substring-for-balanced-string.mdx",
      );
      create("learn/ai/foundation-models/rag/index.md");
      // The conventional index file represents the parent, not /index.
      create("learn/ai/multimodal/qwenvl/index.en.mdx");
      const next = new Map(
        getLegacyDocRedirects(dir).map((r) => [r.source, r]),
      );
      assert.equal(next.has("/zh" + lc + "213-house-robber-ii"), false);
      assert.equal(
        next.has("/zh" + lc + "1234-replace-substring-for-balanced-string"),
        false,
      );
      assert.equal(next.has("/zh/docs/learn/ai/foundation-models/rag"), false);
      assert.equal(next.has("/en/docs/learn/ai/multimodal/qwenvl/index"), true);
    } finally {
      // Only remove the isolated fixture created by mkdtempSync.
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
