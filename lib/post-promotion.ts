import { getSessionMarker } from "@/lib/browser-session";
import { buildFrontmatter } from "@/lib/frontmatter";
import {
  isDescriptionExempt,
  MIN_DESCRIPTION_LENGTH,
} from "@/lib/docs-description.mjs";
import {
  buildDocsNewUrl,
  normalizeDocsPath,
  normalizeDocsPullRequestUrl,
} from "@/lib/github";
import type { ApiResponse, PostView } from "@/app/types/post";

export type PostDraft = Pick<
  PostView,
  "title" | "description" | "tags" | "contentMd"
>;

function draftFilename(title: string) {
  const slugBase =
    title
      .toLowerCase()
      .replace(/[\s_]+/g, "-")
      .replace(/[^\p{L}\p{N}-]/gu, "")
      .slice(0, 64) || "post";
  return `${slugBase}.md`;
}

export function needsDescriptionHint(destinationPath: string, post: PostDraft) {
  if (!destinationPath) return false;
  const path = normalizeDocsPath(
    `${destinationPath}/${draftFilename(post.title)}`,
  );
  return (
    !isDescriptionExempt(path) &&
    (post.description ?? "").trim().length < MIN_DESCRIPTION_LENGTH
  );
}

export function openDocsDraft(destinationPath: string, post: PostDraft) {
  if (!destinationPath) return;
  const { title, description, tags, contentMd } = post;
  const frontmatter = buildFrontmatter({
    title,
    description: description ?? "",
    tags,
  });
  // Markdown 正文首行的缩进可能表示代码块，需要原样保留。
  const params = new URLSearchParams({
    filename: draftFilename(title),
    value: contentMd ? `${frontmatter}\n\n${contentMd}` : `${frontmatter}\n`,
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

  const marker = getSessionMarker();
  const response = await fetch(`/api/posts/${postId}/promote`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(marker ? { satoken: marker } : {}),
    },
    body: JSON.stringify({ prUrl }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.json()) as ApiResponse<void>;
  if (!response.ok || body?.success !== true) {
    throw new Error("Failed to save post pull request");
  }
  return prUrl;
}
