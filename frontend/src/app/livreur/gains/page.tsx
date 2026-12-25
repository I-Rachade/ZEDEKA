"use client";

import { useEffect, useState } from "react";
import { card, Skeleton, TopBar } from "@/app/app/ui";
import { Icon } from "@/components/panel/icons";
import { fcfa } from "@/lib/api";
import { driverFetch } from "@/lib/driver";
import { currentLang, dateLocale } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { ProWalletLink } from "@/components/wallet/ProWalletPanel";

type Earnings = {
  today: number;
  week: number;
  month: number;
  todayCount: number;
  weekCount: number;
  monthCount: number;
  days: { date: string; amount: number; count: number }[];
  employment: "FREELANCE" | "STAFF";
  monthlySalary: number | null;
  // Part de Zedeka pour un indépendant : pourcentage, ou abonnement (null pour un salarié).
  fee: { mode: "COMMISSION" | "SUBSCRIPTION"; keepFood: number; keepParcel: number; subscriptionUntil: string | null; subscriptionLate: boolean } | null;
  recent: { id: string; code: string; type: "FOOD" | "PARCEL"; driverEarning: number; driverBonus?: number; deliveredAt: string; zone: { name: string } }[];
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const PERIODS = [
  { key: "day", label: "Jour", days: 1 },
  { key: "week", label: "Semaine", days: 7 },
  { key: "month", label: "Mois", days: 30 },
] as const;

// Gains du livreur : sa part sur chaque livraison terminée, par jour, semaine ou mois, avec l'évolution et un graphique.
// Un salarié de Zedeka voit son salaire et ses courses, sans montant par course.
export default function EarningsPage() {
  const [data, setData] = useState<Earnings | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["key"]>("week");
  const t = useT();
  useEffect(() => {
    driverFetch<Earnings>("/earnings").then(setData, (e: Error) => setError(e.message));
    driverFetch<{ rating: number | null }>("/today").then((r) => setRating(r.rating), () => {});
  }, []);
  const staff = data?.employment === "STAFF";
  const span = PERIODS.find((p) => p.key === period)!.days;
  const byDay = new Map((data?.days ?? []).map((d) => [d.date, d]));
  const dayAt = (back: number) => iso(new Date(Date.now() - back * 86_400_000));
  const total = (from: number, n: number) => {
    let amount = 0;
    let count = 0;
    for (let i = from; i < from + n; i++) {
      const d = byDay.get(dayAt(i));
      amount += d?.amount ?? 0;
      count += d?.count ?? 0;
    }
    return { amount, count };
  };
  const now = total(0, span);
  const before = total(span, span);
  const change = before.amount > 0 ? Math.round(((now.amount - before.amount) / before.amount) * 100) : null;
  const bars = Array.from({ length: span === 30 ? 30 : 7 }, (_, i) => {
    const date = dayAt((span === 30 ? 29 : 6) - i);
    return { date, amount: byDay.get(date)?.amount ?? 0, count: byDay.get(date)?.count ?? 0 };
  });
  const max = Math.max(1, ...bars.map((b) => (staff ? b.count : b.amount)));
  const previous = { day: "par rapport à hier", week: "par rapport à la semaine passée", month: "par rapport au mois passé" }[period];

  return (
    <div>
      <TopBar title={staff ? t("Mon activité") : t("Mes gains")} />
      <div className="space-y-4 px-4 py-4">
        {!staff && <ProWalletLink fetcher={driverFetch} href="/livreur/solde" />}
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!data ? (
          !error && <Skeleton rows={3} />
        ) : (
          <>
            {/* Période en contrôle segmenté, total en très grand dans une carte verte (écran validé le 25/12). */}
            <div role="tablist" className="grid grid-cols-3 gap-1 rounded-xl bg-stone-200/70 p-1">
              {PERIODS.map((p) => (
                <button
                  key={p.key}
                  role="tab"
                  aria-selected={period === p.key}
                  onClick={() => setPeriod(p.key)}
                  className={`rounded-lg py-2 text-[14px] font-semibold ${period === p.key ? "bg-surface text-stone-900 shadow-sm" : "text-stone-600"}`}
                >
                  {t(p.label)}
                </button>
              ))}
            </div>
            {staff && (
              <div className={`${card} p-4`}>
                <p className="text-xs text-stone-500">{t("Salarié Zedeka · salaire mensuel")}</p>
                <p className="text-2xl font-bold">{data.monthlySalary ? fcfa(data.monthlySalary) : t("À confirmer avec Zedeka")}</p>
              </div>
            )}
            <div className="rounded-[20px] bg-emerald-700 p-5 text-white">
              <p className="text-[13px] text-emerald-100">{t({ day: "Aujourd'hui", week: "Cette semaine", month: "Ce mois" }[period])}</p>
              <p className="text-[40px] font-bold leading-tight tabular-nums">{staff ? t("{n} course(s)", { n: now.count }) : fcfa(now.amount)}</p>
              <p className="text-[13px] text-emerald-100">
                {[!staff ? t("{n} course(s)", { n: now.count }) : null, rating != null ? `★ ${rating.toFixed(1).replace(".", ",")}` : null].filter(Boolean).join(" · ")}
              </p>
              {!staff && change !== null && (
                <p className="mt-2 inline-block rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-semibold">
                  {change >= 0 ? "+" : ""}
                  {change} % {t(previous)}
                </p>
              )}
            </div>
            <section className={`${card} p-4`}>
              <h2 className="font-bold">{t("Par jour")}</h2>
              <div className="mt-4 flex h-32 items-end gap-2" role="img" aria-label={staff ? t("Courses par jour") : t("Gains par jour")}>
                {bars.map((b, i) => {
                  const v = staff ? b.count : b.amount;
                  const last = i === bars.length - 1;
                  return (
                    <div key={b.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                      <span className={`w-full rounded-t-[3px] ${!v ? "bg-stone-200" : last ? "bg-emerald-300" : "bg-emerald-600"}`} style={{ height: `${Math.max(v ? 6 : 2, (v / max) * 100)}%` }} title={staff ? String(b.count) : fcfa(b.amount)} />
                      {bars.length === 7 && <span className="text-[11px] uppercase text-stone-500">{new Date(`${b.date}T12:00:00Z`).toLocaleDateString(dateLocale(currentLang()), { weekday: "narrow" })}</span>}
                    </div>
                  );
                })}
              </div>
              {now.count === 0 && <p className="mt-3 text-[13px] text-stone-500">{t("Aucune course sur cette période. Restez en ligne aux heures de repas.")}</p>}
            </section>
            {data.recent.length > 0 && (
              <section className={`${card} p-4`}>
                <h2 className="font-bold">{t("Dernières courses")}</h2>
                <ul className="mt-2 space-y-2">
                  {data.recent.slice(0, 8).map((o) => (
                    <li key={o.id} className="flex justify-between text-[14px]">
                      <span>
                        {o.code} · {o.zone.name.split(" (")[0]}
                      </span>
                      {!staff && (
                        <span className="text-right font-semibold tabular-nums">
                          {fcfa(o.driverEarning)}
                          {(o.driverBonus ?? 0) > 0 && <span className="block text-xs font-medium text-emerald-700">{t("dont prime {amount}", { amount: fcfa(o.driverBonus!) })}</span>}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {staff ? (
              <p className="text-center text-xs text-stone-500">{t("Vous êtes payé au mois : les courses ne donnent pas de part en plus du salaire.")}</p>
            ) : (
              <details className={`${card} group p-4 text-[14px]`}>
                <summary className="flex cursor-pointer list-none items-center gap-3">
                  <Icon name="help" className="h-5 w-5 shrink-0 text-emerald-700" />
                  <span className="flex-1 font-semibold">{t("Comment est calculée ma part ?")}</span>
                  <Icon name="chevron" className="h-4 w-4 text-stone-400 transition group-open:rotate-90" />
                </summary>
                <div className="mt-3 space-y-1 text-stone-600">
                  <p>{t("Votre part est calculée sur les frais de livraison, selon le taux fixé par Zedeka.")}</p>
                  {data.fee &&
                    (data.fee.mode === "SUBSCRIPTION" ? (
                    <>
                      <p className="font-semibold">{t("Abonnement : vous gardez 100 % des frais de livraison.")}</p>
                      <p className={data.fee.subscriptionLate ? "font-semibold text-red-700" : "text-stone-600"}>
                        {data.fee.subscriptionUntil && !data.fee.subscriptionLate
                          ? t("Payé jusqu'au {date}.", { date: new Date(data.fee.subscriptionUntil).toLocaleDateString(dateLocale(currentLang()), { day: "numeric", month: "long", timeZone: "UTC" }) })
                          : t("Pas d'abonnement payé : le prix du jour est retenu sur votre première course du jour.")}
                      </p>
                    </>
                  ) : data.fee.keepFood + data.fee.keepParcel === 0 ? null : (
                    // « 0 % » faisait peur et semblait faux : rien n'est affiché sans taux réglé.
                    <p className="font-semibold">
                      {data.fee.keepFood === data.fee.keepParcel
                        ? t("Vous gardez {n} % des frais de livraison.", { n: data.fee.keepFood })
                        : t("Vous gardez {food} % sur les repas et {parcel} % sur les colis.", { food: data.fee.keepFood, parcel: data.fee.keepParcel })}
                    </p>
                  ))}
                </div>
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}
