"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useRinging } from "@/components/panel/partner";
import { useI18n } from "@/lib/i18n/client";
import { logout } from "@/lib/restaurant";

// Veille de l'écran du restaurant : fin de session annoncée la veille, et alarme quand le pouls ne passe plus.

const DAY_MS = 24 * 3_600_000;
// Sans pouls réussi depuis 1 min : plus aucune nouvelle commande ne peut sonner ici.
const PULSE_LATE_MS = 60_000;
// Sonnerie arrêtée au bout de 5 min (commerce fermé, box éteinte la nuit) ; le bandeau, lui, reste.
const LOST_RING_MS = 5 * 60_000;

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

// Dernières 24 h avant la fin de la session (7 jours gérant, 30 jours équipe) : on prévient avant le service, au lieu
// d'une coupure à l'heure exacte de la connexion, en plein rush.
export function SessionEnding({ ends }: { ends: number | null }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const now = useNow(60_000);
  if (!ends || ends - now > DAY_MS || ends <= now) return null;
  const at = new Date(ends).toLocaleString(locale, { weekday: "long", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
  const reconnect = () => {
    logout();
    router.replace("/restaurant/connexion");
  };
  return (
    <div role="status" className="sticky top-0 z-40 flex flex-wrap items-center gap-x-3 gap-y-2 bg-amber-100 px-4 py-2 text-sm text-amber-950">
      <p className="min-w-0 flex-1 basis-64">
        <span className="font-semibold">{t("Reconnectez-vous avant le service.")}</span> {t("Cet écran sera déconnecté {at}.", { at })}
      </p>
      <button onClick={reconnect} className="min-h-11 rounded-lg bg-amber-600 px-3 font-semibold text-white">
        {t("Se reconnecter maintenant")}
      </button>
    </div>
  );
}

// Plus de pouls depuis 1 min (Internet coupé, API injoignable) : sonnerie distincte de celle des commandes et bandeau
// en bas de l'écran. Avant, les compteurs restaient figés sans rien dire.
export function PulseLostAlarm({ lastOk }: { lastOk: number }) {
  const { t } = useI18n();
  const now = useNow(5_000);
  const late = now - lastOk >= PULSE_LATE_MS;
  const soundBlocked = useRinging(late && now - lastOk < PULSE_LATE_MS + LOST_RING_MS, 4_000, "lost");
  if (!late) return null;
  const minutes = Math.max(1, Math.floor((now - lastOk) / 60_000));
  return (
    <div role="alert" className="fixed inset-x-0 bottom-0 z-[55] bg-red-700 px-4 py-3 text-center text-white shadow-lg">
      <p className="font-bold">{t("Connexion perdue depuis {n} min", { n: minutes })}</p>
      <p className="text-sm">{t("Les nouvelles commandes ne sonnent plus sur cet écran. Vérifiez le Wi-Fi ou les données mobiles.")}</p>
      {soundBlocked && <p className="mt-1 text-sm">{t("Touchez l'écran une fois pour activer la sonnerie.")}</p>}
    </div>
  );
}
