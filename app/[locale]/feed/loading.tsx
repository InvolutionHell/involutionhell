import { PageSkeleton } from "@/app/components/PageSkeleton";

export default function FeedLoading() {
  return (
    <PageSkeleton target="feed" className="max-w-6xl lg:px-8">
      <div className="border-t-4 border-foreground/30 pt-6 mb-10">
        <div className="h-4 w-32 bg-muted" />
        <div className="mt-2 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div className="flex-1">
            <div className="h-10 md:h-12 w-1/3 bg-muted" />
            <div className="mt-3 h-6 w-2/3 bg-muted" />
          </div>
          <div className="h-10 w-32 bg-muted" />
        </div>
      </div>
      <div className="h-10 mb-6 border-b border-foreground/30">
        <div className="h-full w-48 bg-muted" />
      </div>
      <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {Array.from({ length: 6 }, (_, i) => (
          <li
            key={i}
            className="border border-foreground/30 p-4 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between">
              <div className="h-3 w-16 bg-muted" />
              <div className="h-5 w-20 bg-muted" />
            </div>
            <div className="h-6 w-3/4 bg-muted" />
            <div className="h-4 bg-muted" />
            <div className="h-4 w-5/6 bg-muted" />
            <div className="mt-1 h-5 w-1/3 bg-muted" />
          </li>
        ))}
      </ul>
    </PageSkeleton>
  );
}
