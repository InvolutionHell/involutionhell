import { afterEach, describe, expect, it, vi } from "vitest";
import { githubConstants, normalizeDocsPullRequestUrl } from "@/lib/github";
import { openDocsDraft, recordPostPullRequest } from "@/lib/post-promotion";

const repo = githubConstants.repoBaseUrl;
const prUrl = `${repo}/pull/123`;
const draftUrl = `${repo}/new/main/content/docs/test?filename=post.md&value=body`;

afterEach(() => vi.unstubAllGlobals());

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
    vi.stubGlobal("localStorage", { getItem: () => "test-token" });

    await expect(
      recordPostPullRequest(7, `${prUrl.toLowerCase()}/?foo=bar#discussion`),
    ).resolves.toBe(prUrl);

    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/posts/7/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json", satoken: "test-token" },
      body: JSON.stringify({ prUrl }),
    });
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
