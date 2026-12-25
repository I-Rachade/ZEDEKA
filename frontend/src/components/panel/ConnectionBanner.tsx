"use client";

import { useEffect, useState } from "react";
import { useNetwork } from "@/lib/panelCache";
import { useT } from "@/lib/i18n/client";

// Bandeau des espaces restaurant et admin quand la connexion tombe : les pages gardent ce qu'elles montraient,
// avec l'heure de la dernière mise à jour et la durée de la coupure ; tout se recharge seul au retour du réseau.
export default function ConnectionBanner() {
  const { offline, lastOk, failedAt } = useNetwork();
  const t = useT();
  // Durée affichée remise à jour toutes les 30 s pendant la coupure.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!offline) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [offline]);
  if (!offline) return null;
  const time = lastOk ? new Date(lastOk).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : null;
  const minutes = failedAt ? Math.floor((now - failedAt) / 60_000) : 0;
  return (
    <div role="status" className="sticky top-0 z-40 flex flex-wrap items-center gap-x-2 gap-y-1 bg-night-soft px-4 py-2 text-sm text-white">
      <span className="font-semibold text-amber-300">{minutes >= 1 ? t("Connexion perdue depuis {n} min.", { n: minutes }) : t("Connexion perdue.")}</span>
      <span>{time ? t("Données de {time} affichées, mise à jour au retour du réseau.", { time }) : t("Les données affichées sont celles gardées sur cet appareil.")}</span>
    </div>
  );
}
