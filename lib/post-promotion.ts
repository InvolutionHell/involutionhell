import { buildFrontmatter } from "@/lib/frontmatter";
import { buildDocsNewUrl, normalizeDocsPullRequestUrl } from "@/lib/github";
import type { ApiResponse, PostView } from "@/app/types/post";

export type PostDraft = Pick<
  PostView,
  "title" | "description" | "tags" | "contentMd"
>;

export function openDocsDraft(destinationPath: string, post: PostDraft) {
  if (!destinationPath) return;
  const { title, description, tags, contentMd } = post;
  const frontmatter = buildFrontmatter({
    title,
    description: description ?? "",
    tags,
  });
  const markdownBody = contentMd.trimStart();
  const slugBase =
    title
      .toLowerCase()
      .replace(/[\s_]+/g, "-")
      .replace(/[^\p{L}\p{N}-]/gu, "")
      .slice(0, 64) || "post";
  const params = new URLSearchParams({
    filename: `${slugBase}.md`,
    value: markdownBody
      ? `${frontmatter}\n\n${markdownBody}`
      : `${frontmatter}\n`,
  });
  window.open(
    buildDocsNewUrl(destinationPath, params),
    "_blank",
    "noopener,noreferrer",
  );
}

export async function recordPostPullRequest(postId: number, input: string) {
  const prUrl = normalizeDocsPullRequestUrl(input);
  if (!prUrl) return null;

  const token = localStorage.getItem("satoken");
  const response = await fetch(`/api/posts/${postId}/promote`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { satoken: token } : {}),
    },
    body: JSON.stringify({ prUrl }),
  });
  const body = (await response.json().catch(() => ({}))) as ApiResponse<void>;
  if (!response.ok || body?.success !== true) {
    throw new Error("Failed to save post pull request");
  }
  return prUrl;
}
