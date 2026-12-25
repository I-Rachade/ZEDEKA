import type { Metadata } from "next";
import { TopBar } from "@/app/app/ui";
import { getT } from "@/lib/i18n/server";
import TrackForm from "../TrackForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t("Suivre une commande")} – Zedeka`, robots: { index: false } };
}

// Lien de suivi partagé avec le code seul (/suivi/ZD-…) : le code est déjà rempli, il reste le numéro de téléphone
// utilisé pour commander (le code seul ne suffit pas). Avant : page « Commande introuvable ».
export default async function TrackCodePage({ params }: { params: Promise<{ code: string }> }) {
  const t = await getT();
  const { code } = await params;
  const clean = decodeURIComponent(code).toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
  return (
    <>
      <TopBar title="Suivre une commande" back="/app/commandes" />
      <div className="space-y-4 p-4">
        <p className="text-sm text-stone-600">{t("Pour voir cette commande, saisissez le numéro de téléphone utilisé pour commander.")}</p>
        <TrackForm code={clean} />
      </div>
    </>
  );
}
