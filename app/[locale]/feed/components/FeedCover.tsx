"use client";

import { useState, type ReactNode } from "react";

interface FeedCoverProps {
  src: string;
  alt: string;
  fallback?: ReactNode;
}

export function FeedCover({ src, alt, fallback = null }: FeedCoverProps) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;

  // 远站封面可能在水合前就已被拦截，需同时检查首次挂载状态和之后的加载错误。
  // 不携带本站来源，避免向外站透露页面地址，也兼容微信封面的防盗链要求。
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      className="w-full aspect-[16/9] object-cover border-b border-[var(--foreground)]"
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) setFailed(true);
      }}
      onError={() => setFailed(true)}
    />
  );
}
