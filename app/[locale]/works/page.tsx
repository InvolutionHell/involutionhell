import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { Header } from "@/app/components/Header";
import { Footer } from "@/app/components/Footer";
import { routing } from "@/i18n/routing";
import { getWorkSummaries } from "@/lib/works-source";
import { WORKS_GUIDE_URL, buildWorkSubmitUrl, sortWorks } from "@/lib/works";
import { WorksBrowser } from "./WorksBrowser";

interface Props {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "works" });
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
    alternates: { canonical: `/${locale}/works` },
  };
}

export default async function WorksPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("works");

  const works = sortWorks(getWorkSummaries(locale));

  return (
    <>
      <Header />
      <main className="pt-32 pb-16 bg-[var(--background)] min-h-screen">
        <div className="max-w-6xl mx-auto px-6 lg:px-8">
          <header className="border-t-4 border-[var(--foreground)] pt-6 mb-10">
            <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-500">
              {t("kicker")}
            </div>
            <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <h1 className="font-serif text-4xl md:text-5xl font-black uppercase tracking-tight text-[var(--foreground)]">
                {t("title")}
              </h1>
              <div className="flex items-center gap-3">
                <a
                  href={WORKS_GUIDE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[11px] uppercase tracking-widest text-neutral-500 hover:text-[#CC0000] underline underline-offset-4"
                >
                  {t("guide")}
                </a>
                <a
                  href={buildWorkSubmitUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-umami-event="works_submit_click"
                  className="border border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)] px-4 py-2 font-sans text-xs font-bold uppercase tracking-widest hover:bg-[#CC0000] hover:border-[#CC0000] transition-colors"
                >
                  {t("submit")}
                </a>
              </div>
            </div>
            <p className="mt-4 text-sm md:text-base text-neutral-600 dark:text-neutral-400 max-w-2xl leading-relaxed">
              {t("intro")}
            </p>
          </header>

          <WorksBrowser works={works} />
        </div>
      </main>
      <Footer />
    </>
  );
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}
