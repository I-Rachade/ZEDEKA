import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getT } from "@/lib/i18n/server";
import RestaurantView from "@/app/r/[slug]/RestaurantView";
import { RememberTablet } from "@/components/TabletSetup";
import { loadKiosk } from "./loadKiosk";

type Props = { params: Promise<{ token: string }> };

// Borne de commande : la tablette posée dans le restaurant ouvre la carte ; le client commande seul et paie au comptoir.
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
      <RestaurantView restaurant={found.restaurant} table={{ number: 0, token, calls: false, kiosk: true }} />
    </>
  );
}
