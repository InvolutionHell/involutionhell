/**
 * 仅供公开页面读取数据。初次请求沿用 Next 的缓存和渲染内去重。
 * no-store 只跳过数据缓存，无法阻止同一次渲染复用失败的 GET 响应。
 * 每次重试都传入新的超时信号，既跳过去重，也限制单次等待时长。
 */
export function fetchPublicGet(
  url: string,
  attempt: { revalidate: number } | { noStore: true },
): Promise<Response> {
  return fetch(url, {
    headers: {
      accept: "application/json",
      "user-agent": "InvolutionHell-SSR/1.0 (+https://involutionhell.com)",
    },
    ...("noStore" in attempt
      ? { cache: "no-store", signal: AbortSignal.timeout(8_000) }
      : { next: { revalidate: attempt.revalidate } }),
  });
}
