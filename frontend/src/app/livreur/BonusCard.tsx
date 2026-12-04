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
  // Livreur salarié : primes de son contrat de travail et ses compteurs (null pour un indépendant).
  contract: {
    today: number;
    month: number;
    tenthRank: number;
    tenthMin: number;
    tier1Rank: number;
    tier1Bonus: number;
    tier2Rank: number;
    tier2Bonus: number;
    monthRank: number;
    monthBonus: number;
  } | null;
};

// Primes du moment sur l'accueil : pluie, série en cours, « Il pleut » à signaler ; pour un salarié, les primes de
// son contrat de travail et où il en est.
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
  const c = b.contract;
  // Primes du contrat, dans l'ordre des rangs : atteinte quand le compteur a passé le rang.
  const steps = c
    ? [
        c.tenthRank > 0 && { key: "tenth", done: c.today >= c.tenthRank, text: t("🎯 {rank}e livraison du jour : ses frais sont pour toi (au moins {amount}).", { rank: c.tenthRank, amount: fcfa(c.tenthMin) }) },
        c.tier1Rank > 0 && c.tier1Bonus > 0 && { key: "t1", done: c.today >= c.tier1Rank, text: t("🎯 {rank}e livraison du jour : +{amount}.", { rank: c.tier1Rank, amount: fcfa(c.tier1Bonus) }) },
        c.tier2Rank > 0 && c.tier2Bonus > 0 && { key: "t2", done: c.today >= c.tier2Rank, text: t("🎯 {rank}e livraison du jour : +{amount}.", { rank: c.tier2Rank, amount: fcfa(c.tier2Bonus) }) },
        c.monthRank > 0 && c.monthBonus > 0 && { key: "m", done: c.month >= c.monthRank, text: t("📅 {rank} livraisons dans le mois : +{amount}.", { rank: c.monthRank, amount: fcfa(c.monthBonus) }) },
      ].filter((x): x is { key: string; done: boolean; text: string } => !!x)
    : [];
  if (!streakOn && b.rainBonus <= 0 && steps.length === 0) return null;
  return (
    <section className={`${card} space-y-2 p-4 text-sm`}>
      <h2 className="font-semibold">{t("Mes primes")}</h2>
      {c && steps.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium">{t("Primes de mon contrat")}</p>
          <p className="text-stone-600">{t("Aujourd'hui : {n} livraison(s) réussie(s). Ce mois : {m}.", { n: c.today, m: c.month })}</p>
          <ul className="space-y-0.5">
            {steps.map((x) => (
              <li key={x.key} className={x.done ? "font-medium text-emerald-700" : "text-stone-600"}>
                {x.text} {x.done && t("✓ atteint")}
              </li>
            ))}
          </ul>
        </div>
      )}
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
