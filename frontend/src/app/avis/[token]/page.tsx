import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getT } from "@/lib/i18n/server";
import { serverGet } from "@/lib/serverApi";
import { RememberTablet } from "@/components/TabletSetup";
import FeedbackTablet from "./FeedbackTablet";

type Props = { params: Promise<{ token: string }> };
type Info = { restaurant: { name: string; logoUrl: string | null } };

// Tablette d'avis posée à la sortie du restaurant.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t("Votre avis")} – Zedeka`, robots: { index: false } };
}

export default async function FeedbackPage({ params }: Props) {
  const { token } = await params;
  const info = await serverGet<Info>(`/api/avis/${encodeURIComponent(token)}`);
  if (!info) notFound();
  return (
    <>
      <RememberTablet kind="avis" token={token} />
      <FeedbackTablet token={token} name={info.restaurant.name} />
    </>
  );
}
