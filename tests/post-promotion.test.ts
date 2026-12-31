import { afterEach, describe, expect, it, vi } from "vitest";
import { isDescriptionExempt } from "@/lib/docs-description.mjs";
import { SESSION_MARKER_KEY } from "@/lib/browser-session";
import { githubConstants, normalizeDocsPullRequestUrl } from "@/lib/github";
import {
  needsDescriptionHint,
  openDocsDraft,
  recordPostPullRequest,
} from "@/lib/post-promotion";

const repo = githubConstants.repoBaseUrl;
const prUrl = `${repo}/pull/123`;
const draftUrl = `${repo}/new/main/content/docs/test?filename=post.md&value=body`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("知识库投稿", () => {
  it("打开草稿后可改选目录重试，两次均不写入投稿记录", () => {
    const open = vi.fn().mockReturnValue(null);
    const fetch = vi.fn();
    vi.stubGlobal("window", { open });
    vi.stubGlobal("fetch", fetch);
    const post = {
      title: "Hello World",
      description: null,
      tags: [],
      contentMd: "正文",
    };

    openDocsDraft("first", post);
    openDocsDraft("second", post);

    expect(fetch).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(2);
    for (const [i, dir] of ["first", "second"].entries()) {
      const url = new URL(open.mock.calls[i][0]);
      expect(url.pathname).toBe(
        `/InvolutionHell/involutionhell/new/main/content/docs/${dir}`,
      );
      expect(url.searchParams.get("filename")).toBe("hello-world.md");
      expect(url.searchParams.get("value")).toContain("\n\n正文");
    }
  });

  it("摘要不足也能打开草稿，保留首行代码缩进和原摘要", () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    const post = {
      title: "代码示例",
      description: "简介",
      tags: [],
      contentMd: "    const a = 1;\n    const b = 2;",
    };

    expect(needsDescriptionHint("learn/cs", post)).toBe(true);
    openDocsDraft("learn/cs", post);
    const value = new URL(open.mock.calls[0][0]).searchParams.get("value");
    expect(value).toContain('description: "简介"');
    expect(value).toContain(`---\n\n${post.contentMd}`);
  });

  it.each([
    ["", null, false],
    ["learn/cs", null, true],
    ["learn/cs", ` ${"文".repeat(59)} `, true],
    ["learn/cs", "文".repeat(60), false],
    ["career/interview-prep/leetcode", "", false],
    ["career/interview-prep/leetcode-extra", "", true],
  ] as const)(
    "按投稿目录和去除两端空白后的摘要判断提示 %s %s",
    (dir, description, expected) => {
      expect(
        needsDescriptionHint(dir, {
          title: "示例",
          description,
          tags: [],
          contentMd: "正文",
        }),
      ).toBe(expected);
    },
  );

  it.each([
    ["career/interview-prep/leetcode/1.md", true],
    ["career/interview-prep/leetcode-extra/1.md", false],
    ["learn/cs/a_translated.md", true],
    ["learn/cs/a_translated.mdx", true],
    ["learn/cs/a.md", false],
  ] as const)(
    "文档检查在 Windows 和 Unix 路径下豁免规则一致 %s",
    (path, exempt) => {
      const rel = `content/docs/${path}`;
      expect(isDescriptionExempt(rel)).toBe(exempt);
      expect(isDescriptionExempt(rel.replaceAll("/", "\\"))).toBe(exempt);
    },
  );

  it.each([
    draftUrl,
    `${repo}/issues/123`,
    `${repo}/pull/0`,
    `${repo}/pull/123/other`,
    "https://github.com/other/repo/pull/123",
    "https://github.com.example.org/InvolutionHell/involutionhell/pull/123",
    "javascript:alert(1)",
  ])("不展示或保存无效记录 %s", async (url) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(normalizeDocsPullRequestUrl(url)).toBeNull();
    await expect(recordPostPullRequest(7, url)).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("仅保存本仓库规范化的 PR 地址", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ success: true }));
    vi.stubGlobal("fetch", fetch);
    const marker = `ih1.${"a".repeat(64)}`;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === SESSION_MARKER_KEY ? marker : null),
    });

    await expect(
      recordPostPullRequest(7, `${prUrl.toLowerCase()}/?foo=bar#discussion`),
    ).resolves.toBe(prUrl);

    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/posts/7/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json", satoken: marker },
      body: JSON.stringify({ prUrl }),
      signal: expect.any(AbortSignal),
    });
  });

  it("保存超时后可用同一链接再次提交", async () => {
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(controller.signal);
    const fetch = vi
      .fn()
      .mockImplementationOnce(
        (_url: string, { signal }: { signal: AbortSignal }) =>
          new Promise<Response>((_, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          }),
      )
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("localStorage", { getItem: () => null });

    const pending = recordPostPullRequest(7, prUrl);
    expect(timeout).toHaveBeenCalledWith(30_000);
    controller.abort(new DOMException("保存超时", "TimeoutError"));
    await expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    await expect(recordPostPullRequest(7, prUrl)).resolves.toBe(prUrl);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [200, false],
    [500, true],
  ] as const)("HTTP %i、success=%s 时保存失败", async (status, success) => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ success }, { status })),
    );
    await expect(recordPostPullRequest(7, prUrl)).rejects.toThrow();
  });
});
