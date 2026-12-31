import type { ReactNode } from "react";
import { LoadingStatus } from "./LoadingStatus";

export function PageSkeleton({
  target,
  className,
  children,
}: {
  target: "feed" | "rank" | "profile";
  className: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background pt-32 pb-16">
      <LoadingStatus target={target} />
      <div
        aria-hidden="true"
        className={`mx-auto px-6 motion-safe:animate-pulse ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
