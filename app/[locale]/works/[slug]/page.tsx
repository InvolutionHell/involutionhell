import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { Header } from "@/app/components/Header";
import { Footer } from "@/app/components/Footer";
import { GiscusComments } from "@/app/components/GiscusComments";
import { EditOnGithub } from "@/app/components/EditOnGithub";
import { LicenseNotice } from "@/app/components/LicenseNotice";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getMDXComponents } from "@/mdx-components";
import { sanitizeExternalUrl } from "@/lib/url-safety";
import { buildWorkEditUrl } from "@/lib/works";
import { toWorkSummary, worksSource } from "@/lib/works-source";
import { WorkCover } from "../WorkCover";

interface Props {
  params: Promise<{ locale: string; slug: string }>;
}

export const dynamicParams = false;

export function generateStaticParams() {
  return routing.locales.flatMap((locale) =>
    worksSource
      .getPages(locale)
      .map((page) => ({ locale, slug: page.slugs.join("/") })),
  );
}

function loadPage(locale: string, slug: string) {
  if (!hasLocale(routing.locales, locale)) notFound();
  const page = worksSource.getPage([slug], locale);
  if (!page) notFound();
  return page;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const page = loadPage(locale, slug);
  return {
    title: `${page.data.title} · Involution Hell`,
    description: page.data.description,
    alternates: { canonical: `/${locale}/works/${slug}` },
    openGraph: {
      title: page.data.title,
      description: page.data.description,
      url: `/${locale}/works/${slug}`,
      type: "article",
    },
  };
}

export default async function WorkPage({ params }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const page = loadPage(locale, slug);
  const t = await getTranslations("works");
  const work = toWorkSummary(page);
  const Mdx = page.data.body;
  const demo = sanitizeExternalUrl(work.demo);
  const repo = sanitizeExternalUrl(work.repo);

  return (
    <>
      <Header />
      <main className="pt-32 pb-16 bg-[var(--background)] min-h-screen">
        <article className="max-w-3xl mx-auto px-6 lg:px-8">
          <Link
            href="/works"
            className="font-mono text-[11px] uppercase tracking-widest text-neutral-500 hover:text-[#CC0000]"
          >
            ← {t("back")}
          </Link>

          <header className="border-t-4 border-[var(--foreground)] pt-6 mt-4 mb-8">
            <div className="flex flex-wrap items-center gap-2">
              {work.sample && (
                <span className="font-mono text-[10px] uppercase tracking-widest text-[#CC0000] border border-[#CC0000] px-1.5 py-0.5">
                  {t("sample")}
                </span>
              )}
              {work.topics.map((tp) => (
                <Link
                  key={tp}
                  href={`/works?topic=${tp}`}
                  className="font-mono text-[10px] uppercase tracking-widest text-neutral-500 border border-neutral-400 px-1.5 py-0.5 hover:border-[#CC0000] hover:text-[#CC0000]"
                >
                  {t(`topics.${tp}`)}
                </Link>
              ))}
            </div>
            <h1 className="font-serif text-3xl md:text-4xl font-black tracking-tight mt-3 text-[var(--foreground)]">
              {work.title}
            </h1>
            <p className="mt-3 text-base text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {work.description}
            </p>

            <dl className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 border-y border-[var(--foreground)]/40 py-4 font-mono text-xs">
              <div>
                <dt className="uppercase tracking-widest text-neutral-500 text-[10px]">
                  {t("by")}
                </dt>
                <dd className="mt-1 flex items-center gap-2">
                  {work.authorGithub ? (
                    <a
                      href={`https://github.com/${work.authorGithub}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 hover:text-[#CC0000]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`https://github.com/${work.authorGithub}.png?size=48`}
                        alt=""
                        width={20}
                        height={20}
                        className="rounded-full"
                      />
                      {work.author}
                    </a>
                  ) : (
                    work.author
                  )}
                </dd>
              </div>
              <div>
                <dt className="uppercase tracking-widest text-neutral-500 text-[10px]">
                  {t("published")}
                </dt>
                <dd className="mt-1">{work.date}</dd>
              </div>
              {work.tools.length > 0 && (
                <div>
                  <dt className="uppercase tracking-widest text-neutral-500 text-[10px]">
                    {t("tools")}
                  </dt>
                  <dd className="mt-1">{work.tools.join(" / ")}</dd>
                </div>
              )}
            </dl>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              {demo && (
                <a
                  href={demo}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-umami-event="works_demo_click"
                  className="border border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)] px-3 py-1.5 font-mono text-xs uppercase tracking-widest hover:bg-[#CC0000] hover:border-[#CC0000] transition-colors"
                >
                  {t("demo")} ↗
                </a>
              )}
              {repo && (
                <a
                  href={repo}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-umami-event="works_repo_click"
                  className="border border-[var(--foreground)] px-3 py-1.5 font-mono text-xs uppercase tracking-widest hover:bg-[var(--foreground)] hover:text-[var(--background)] transition-colors"
                >
                  {t("repo")} ↗
                </a>
              )}
              <EditOnGithub href={buildWorkEditUrl(page.path)} />
            </div>
          </header>

          {work.cover && (
            <div className="mb-8 border border-[var(--foreground)]">
              <WorkCover work={work} />
            </div>
          )}

          <div className="prose max-w-none">
            <Mdx components={getMDXComponents()} />
          </div>

          <section className="mt-16">
            <GiscusComments docId={`works/${slug}`} />
          </section>
          <LicenseNotice className="mt-16" />
        </article>
      </main>
      <Footer />
    </>
  );
}
