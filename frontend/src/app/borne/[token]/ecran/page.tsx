import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { type KioskInfo } from "@/lib/api";
import { getT } from "@/lib/i18n/server";
import { serverGet } from "@/lib/serverApi";
import CustomerScreen from "./CustomerScreen";

type Props = { params: Promise<{ token: string }> };

// Écran client de la borne (téléviseur face aux clients) : où en est chaque numéro d'appel.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const kiosk = await serverGet<KioskInfo>(`/api/borne/${encodeURIComponent(token)}`);
  const t = await getT();
  return { title: kiosk ? `${t("Écran client")} · ${kiosk.restaurant.name} – Zedeka` : `${t("Borne introuvable")} – Zedeka`, robots: { index: false } };
}

export default async function CustomerScreenPage({ params }: Props) {
  const { token } = await params;
  const kiosk = await serverGet<KioskInfo>(`/api/borne/${encodeURIComponent(token)}`);
  if (!kiosk) notFound();
  return <CustomerScreen token={token} name={kiosk.restaurant.name} payFirst={!!kiosk.payFirst} />;
}
