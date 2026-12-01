"use client";

import { useEffect, useState } from "react";
import { card } from "@/app/app/ui";
import { fcfa } from "@/lib/api";
import { driverFetch } from "@/lib/driver";
import { useT } from "@/lib/i18n/client";

type Bonus = {
  raining: boolean;
  rainBonus: number;
  streak: number;
  streakLength: number;
  streakBonus: number;
};

// Primes du moment sur l'accueil (tous les livreurs) : pluie, série en cours, et « Il pleut » à signaler.
export default function BonusCard() {
  const t = useT();
  const [b, setB] = useState<Bonus | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const load = () => driverFetch<Bonus>("/bonus").then(setB, () => {});
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, []);
  if (!b) return null;
  const streakOn = b.streakBonus > 0 && b.streakLength > 0;
  if (!streakOn && b.rainBonus <= 0) return null;
  return (
    <section className={`${card} space-y-2 p-4 text-sm`}>
      <h2 className="font-semibold">{t("Mes primes")}</h2>
      {b.rainBonus > 0 && (
        <p className={b.raining ? "font-medium text-sky-700" : "text-stone-600"}>
          {b.raining ? t("🌧️ Prime pluie active : +{amount} par course.", { amount: fcfa(b.rainBonus) }) : t("🌧️ Prime pluie : +{amount} par course quand il pleut.", { amount: fcfa(b.rainBonus) })}
        </p>
      )}
      {streakOn && (
        <div>
          <p className="text-stone-600">{t("🔥 Série : {done} / {total} courses sans désistement, +{amount} à la clé.", { done: b.streak, total: b.streakLength, amount: fcfa(b.streakBonus) })}</p>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-stone-100">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(100, (b.streak / b.streakLength) * 100)}%` }} />
          </div>
        </div>
      )}
      {b.rainBonus > 0 && !b.raining && (
        <button
          onClick={() =>
            driverFetch<{ raining: boolean }>("/rain", { method: "POST" }).then(
              (r) => setNote(r.raining ? t("La prime pluie est déjà active.") : t("Merci, la répartition est prévenue. Elle active la prime pluie si c'est confirmé.")),
              (e: Error) => setNote(e.message),
            )
          }
          className="text-sm font-semibold text-sky-700 underline"
        >
          {t("Il pleut ? Signaler à la répartition")}
        </button>
      )}
      {note && <p className="text-xs text-stone-500">{note}</p>}
    </section>
  );
}
