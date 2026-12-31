import { PageSkeleton } from "@/app/components/PageSkeleton";

export default function ProfileLoading() {
  return (
    <PageSkeleton target="profile" className="max-w-7xl lg:px-8">
      <div className="border-t-4 border-foreground/30 pt-6 mb-12">
        <div className="h-4 w-40 bg-muted" />
        <div className="mt-2 h-10 md:h-12 w-1/3 bg-muted" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="min-w-0 lg:col-span-5 self-start border border-foreground/30 p-8 lg:p-10 flex flex-col gap-6">
          <div className="h-4 w-24 bg-muted" />
          <div className="size-24 bg-muted" />
          <div>
            <div className="h-9 w-2/3 bg-muted" />
            <div className="mt-2 h-4 w-1/3 bg-muted" />
          </div>
          <ul className="border-t border-foreground/30 pt-4 grid grid-cols-3 gap-4">
            {Array.from({ length: 3 }, (_, i) => (
              <li key={i}>
                <div className="h-8 w-2/3 bg-muted" />
                <div className="mt-1 h-3 bg-muted" />
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0 lg:col-span-7 border border-foreground/30 p-6 lg:p-8 space-y-4">
          <div className="h-8 w-1/3 bg-muted" />
          <div className="h-14 bg-muted" />
          <div className="h-14 bg-muted" />
          <div className="h-14 bg-muted" />
        </div>
      </div>
    </PageSkeleton>
  );
}
