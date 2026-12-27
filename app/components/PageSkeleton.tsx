import type { ReactNode } from "react";

export function PageSkeleton({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <div role="status" className="min-h-screen bg-background pt-32 pb-16">
      <span className="sr-only">
        <span className="[&:lang(en)]:hidden">正在加载…</span>
        <span className="[&:lang(zh)]:hidden">Loading…</span>
      </span>
      <div
        aria-hidden="true"
        className={`mx-auto px-6 motion-safe:animate-pulse ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
