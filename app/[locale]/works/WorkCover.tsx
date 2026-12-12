import { sanitizeMediaUrl } from "@/lib/url-safety";
import type { WorkSummary } from "@/lib/works";

export function WorkCover({ work }: { work: WorkSummary }) {
  const src = sanitizeMediaUrl(work.cover);
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={work.title}
        loading="lazy"
        className="w-full aspect-[16/9] object-cover border-b border-[var(--foreground)]"
      />
    );
  }
  return (
    <div className="w-full aspect-[16/9] border-b border-[var(--foreground)] bg-neutral-100 dark:bg-neutral-900 flex items-center justify-center p-6">
      <span className="font-serif text-2xl font-black uppercase tracking-tight text-neutral-300 dark:text-neutral-700 text-center line-clamp-2">
        {work.title}
      </span>
    </div>
  );
}
