import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getT } from "@/lib/i18n/server";
import { RememberTablet } from "@/components/TabletSetup";
import KioskApp from "./kiosk/KioskApp";
import { loadKiosk } from "./loadKiosk";

type Props = { params: Promise<{ token: string }> };

// Borne de commande en libre-service (kiosk/KioskApp.tsx) : le client commande seul et paie au comptoir.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const found = await loadKiosk(token);
  const t = await getT();
  if (!found) return { title: `${t("Borne introuvable")} – Zedeka`, robots: { index: false } };
  return { title: `${t("Borne de commande")} · ${found.restaurant.name} – Zedeka`, robots: { index: false } };
}

export default async function KioskPage({ params }: Props) {
  const { token } = await params;
  const found = await loadKiosk(token);
  if (!found) notFound();
  return (
    <>
      <RememberTablet kind="borne" token={token} />
      <KioskApp restaurant={found.restaurant} token={token} payFirst={!!found.kiosk.payFirst} />
    </>
  );
}
