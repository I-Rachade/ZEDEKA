import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getT } from "@/lib/i18n/server";
import { loadKiosk } from "../loadKiosk";
import KioskCheckout from "./KioskCheckout";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t("Valider la commande")} – Zedeka`, robots: { index: false } };
}

export default async function KioskCheckoutPage({ params }: Props) {
  const { token } = await params;
  const found = await loadKiosk(token);
  if (!found) notFound();
  return <KioskCheckout restaurant={found.restaurant} token={token} />;
}
