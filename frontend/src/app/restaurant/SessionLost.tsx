"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/panel/icons";
import { useRinging } from "@/components/panel/partner";
import { useT } from "@/lib/i18n/client";

// Sonnerie arrêtée au bout de 2 minutes : un commerce fermé ne sonne pas toute la nuit. Le message, lui, reste.
const RING_MS = 2 * 60_000;

// Écran plein quand la session se ferme pendant le service (déconnexion partout, mot de passe changé, session trop
// ancienne). Avant, la page gardait son air normal et les nouvelles commandes n'y sonnaient plus.
export default function SessionLost() {
  const t = useT();
  const [ringing, setRinging] = useState(true);
  const soundBlocked = useRinging(ringing, 5000);

  useEffect(() => {
    const previous = document.title;
    document.title = `${t("Reconnectez-vous")} – Zedeka`;
    const timer = setTimeout(() => setRinging(false), RING_MS);
    return () => {
      clearTimeout(timer);
      document.title = previous;
    };
  }, [t]);

  return (
    <div role="alertdialog" aria-labelledby="session-lost-title" className="fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-6 bg-red-800 p-6 text-center text-white">
      <span className="grid h-24 w-24 place-items-center rounded-full bg-white text-red-800">
        <Icon name="bell" className="h-12 w-12" />
      </span>
      <div className="max-w-md">
        <h1 id="session-lost-title" className="text-3xl font-bold">
          {t("Cet écran est déconnecté")}
        </h1>
        <p className="mt-3 text-lg">{t("Les nouvelles commandes ne sonnent plus ici. Reconnectez-vous pour continuer à les recevoir.")}</p>
      </div>
      {ringing && soundBlocked && <p className="rounded-lg bg-white/15 px-3 py-2 text-sm">{t("Touchez l'écran une fois pour activer la sonnerie.")}</p>}
      <a href="/restaurant/connexion" className="flex min-h-14 w-full max-w-sm items-center justify-center rounded-xl bg-white px-6 text-lg font-bold text-red-800">
        {t("Se reconnecter")}
      </a>
    </div>
  );
}
