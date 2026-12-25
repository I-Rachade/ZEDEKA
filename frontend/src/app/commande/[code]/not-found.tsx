"use client";

import { usePathname } from "next/navigation";
import TrackForm from "@/app/suivi/TrackForm";
import { TopBar } from "@/app/app/ui";
import { Icon } from "@/components/panel/icons";
import { useT } from "@/lib/i18n/client";

// Code faux ou commande absente : on reste dans l'appli, le formulaire est sur place (code déjà rempli),
// avec l'exemple de code et l'aide WhatsApp (écran validé le 25/12). Avant : page « Commande introuvable » et deux boutons.
export default function OrderNotFound() {
  const t = useT();
  const path = usePathname() ?? "";
  const code = decodeURIComponent(path.split("/")[2] ?? "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
  const help = `https://wa.me/22878278744?text=${encodeURIComponent(t("Bonjour Zedeka, je ne retrouve pas ma commande {code}.", { code }))}`;
  return (
    <>
      <TopBar title="Suivre une commande" back="/app/commandes" />
      <div className="space-y-5 p-4">
        <div className="pt-4 text-center">
          <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-amber-100 text-amber-800">
            <Icon name="search" className="h-9 w-9" />
          </span>
          <h1 className="mt-4 text-xl font-bold">{t("Nous ne trouvons pas cette commande")}</h1>
          <p className="mx-auto mt-2 max-w-xs text-sm text-stone-600">
            {t("Le code ressemble à ZD-K7MQ-3XPA. Vous le trouvez dans le SMS ou le message WhatsApp reçu.")}
          </p>
        </div>
        <TrackForm code={code} />
        <a
          href={help}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-surface font-semibold text-[#1a8f48] ring-1 ring-stone-200"
        >
          <Icon name="chat" className="h-5 w-5" />
          {t("Demander de l'aide sur WhatsApp")}
        </a>
      </div>
    </>
  );
}
