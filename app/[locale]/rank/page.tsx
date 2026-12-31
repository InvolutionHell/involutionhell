import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import { Header } from "@/app/components/Header";
import { Footer } from "@/app/components/Footer";
import { ContributorRow } from "@/app/components/rank/ContributorRow";
import { RankTabs } from "@/app/components/rank/RankTabs";
import { Suspense } from "react";

import leaderboardData from "@/generated/site-leaderboard.json";

// SEO: rank 页用 canonical + 稳定 title/description，避免 tab/window 参数造成重复索引
export async function generateMetadata({
  params,
}: Pick<PageProps, "params">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const title = locale === "en" ? "Contributors Rank" : "贡献者排行榜";
  const description =
    locale === "en"
      ? "Contributor leaderboard and popular documents from the Involution Hell open-source community."
      : "Involution Hell 开源社区的贡献者排行榜、文档贡献统计和热门文档。";
  const canonical = `/${locale}/rank`;
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title: `${title} · Involution Hell`,
      description,
      url: canonical,
      type: "website",
    },
  };
}

import { MAINTAINERS } from "@/lib/admins";

const rawRanks = leaderboardData as {
  id: string;
  name: string;
  points: number;
  commits: number;
  avatarUrl: string;
  contributedDocs?: { id: string; title: string; url: string }[];
}[];

const mockRanks = rawRanks.filter((user) => !MAINTAINERS.includes(user.name));

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string; window?: string }>;
}

export default async function RankPage({ searchParams }: PageProps) {
  const { tab, window: win } = await searchParams;
  const maxPoints = mockRanks.length > 0 ? mockRanks[0].points : 100;

  const initialTab = tab === "hot" ? "hot" : "contributors";
  const initialWindow =
    win === "7d" || win === "all" ? (win as "7d" | "all") : "30d";

  return (
    <>
      <Header />
      <main className="min-h-screen pt-32 pb-16 newsprint-texture">
        <div className="container mx-auto px-6 max-w-4xl">
          <div className="mb-12 border-b-4 border-[var(--foreground)] pb-4">
            <h1 className="text-5xl md:text-7xl font-serif font-black uppercase text-[var(--foreground)]">
              Leaderboard
            </h1>
            <p className="font-mono text-sm uppercase tracking-widest mt-4 text-neutral-500">
              The Hall of Fame — Top Contributors & Hot Docs
            </p>
          </div>

          <Suspense>
            <RankTabs initialTab={initialTab} initialWindow={initialWindow}>
              <div className="flex flex-col gap-4">
                {mockRanks.map((user, idx) => (
                  <ContributorRow
                    key={user.id}
                    user={user}
                    idx={idx}
                    maxPoints={maxPoints}
                  />
                ))}
              </div>
            </RankTabs>
          </Suspense>
        </div>
      </main>
      <Footer />
    </>
  );
}
