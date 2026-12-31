import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Header } from "@/app/components/Header";
import { Footer } from "@/app/components/Footer";
import { routing } from "@/i18n/routing";
import { McpConnectClient } from "./McpConnectClient";

interface Props {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("mcpConnect");
  const title = t("title");
  const description = t("intro");
  const canonical = `/${locale}/mcp`;
  return {
    title,
    description,
    alternates: {
      canonical,
      languages: {
        "zh-CN": "/zh/mcp",
        "en-US": "/en/mcp",
        "x-default": "/zh/mcp",
      },
    },
    openGraph: { title, description, url: canonical, type: "website" },
  };
}

export default async function McpConnectPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <>
      <Header />
      <main className="min-h-screen bg-[var(--background)] pb-20 pt-36 newsprint-texture">
        <McpConnectClient />
      </main>
      <Footer />
    </>
  );
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}
