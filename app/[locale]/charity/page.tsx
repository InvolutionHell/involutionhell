import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import Board from "./Board";
export const metadata: Metadata = {
  title: "公益进度看板",
  robots: { index: false, follow: false },
};
export const dynamic = "force-static";
export default async function CharityPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <Board locale={locale} />;
}
