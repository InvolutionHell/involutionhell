import { PageSkeleton } from "@/app/components/PageSkeleton";

export default function RankLoading() {
  return (
    <PageSkeleton target="rank" className="max-w-4xl">
      <div className="mb-12 border-b-4 border-foreground/30 pb-4">
        <div className="h-9 sm:h-12 md:h-18 w-2/3 bg-muted" />
        <div className="mt-4 h-5 w-1/2 bg-muted" />
      </div>
      <div className="mb-10 border-b-4 border-foreground/30">
        <div className="h-11 w-64 max-w-full bg-muted" />
      </div>
      <ol className="flex flex-col gap-4">
        {Array.from({ length: 6 }, (_, i) => (
          <li
            key={i}
            className="flex flex-col md:flex-row md:items-center gap-4 border border-foreground/30 p-4"
          >
            <div className="h-8 w-12 bg-muted" />
            <div className="size-12 bg-muted" />
            <div className="flex-1">
              <div className="h-6 w-32 bg-muted" />
              <div className="mt-2 h-4 w-16 bg-muted" />
            </div>
            <div className="w-full md:w-64 lg:w-96 h-6 bg-muted" />
          </li>
        ))}
      </ol>
    </PageSkeleton>
  );
}
