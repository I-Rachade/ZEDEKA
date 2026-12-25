"use client";

import { useEffect, useState } from "react";
import { card, Skeleton, TopBar } from "@/app/app/ui";
import { fcfa } from "@/lib/api";
import { driverFetch } from "@/lib/driver";
import { currentLang, dateLocale } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";

type Cash = {
  total: number;
  // Payé aux restaurants sur place (livreur indépendant) : retenu sur les espèces à remettre.
  advances: number;
  orders: { id: string; code: string; total: number; received: number; advance: number; amount: number; cashNote: string | null; deliveredAt: string }[];
  handovers: { id: string; amount: number; createdAt: string; orders: number }[];
};

const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(currentLang()), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });

// Espèces encaissées et pas encore remises à Zedeka.
export default function CashPage() {
  const [data, setData] = useState<Cash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  useEffect(() => {
    driverFetch<Cash>("/cash").then(setData, (e: Error) => setError(e.message));
  }, []);

  return (
    <div>
      <TopBar title="Espèces" />
      <div className="space-y-4 px-4 py-4">
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!data ? (
          !error && <Skeleton rows={2} />
        ) : (
          <>
            {/* Carte blanche avec un badge, 3 étapes, historique simple quand il est vide (écran validé le 25/12). */}
            <section className={`${card} p-5`}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-stone-500">{t("À remettre à Zedeka")}</p>
                {data.total === 0 ? (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] font-semibold text-emerald-700">{t("Rien à remettre")}</span>
                ) : (
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[12px] font-semibold text-amber-900">{t("{n} livraison(s)", { n: data.orders.length })}</span>
                )}
              </div>
              <p className="mt-1 text-[34px] font-bold leading-tight tabular-nums">{fcfa(data.total)}</p>
              <p className="mt-1 text-[13px] text-stone-500">{t("Remettez la somme à la répartition en fin de service.")}</p>
              {data.advances > 0 && <p className="mt-1 text-[13px] text-stone-500">{t("Déjà déduit : {amount} payés aux restaurants.", { amount: fcfa(data.advances) })}</p>}
            </section>
            {data.orders.length > 0 && (
              <section className={card}>
                <h2 className="px-4 pt-4 font-semibold">{t("Détail")}</h2>
                <ul className="divide-y divide-stone-100">
                  {data.orders.map((o) => (
                    <li key={o.id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                      <div>
                        <p className="font-medium">{o.code}</p>
                        <p className="text-stone-500">{when(o.deliveredAt)}</p>
                        {o.cashNote && <p className="text-amber-800">{t("Écart : {note} (total {total})", { note: o.cashNote, total: fcfa(o.total) })}</p>}
                        {o.advance > 0 && <p className="text-stone-500">{t("Reçu {received}, payé au restaurant {advance}", { received: fcfa(o.received), advance: fcfa(o.advance) })}</p>}
                      </div>
                      <p className="font-semibold">{fcfa(o.amount)}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section>
              <h2 className="px-1 pb-2 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Comment ça marche")}</h2>
              <ol className={`${card} divide-y divide-stone-100`}>
                {[t("Le client vous paie en espèces"), t("La somme s'ajoute ici"), t("Vous la remettez à la répartition, la remise est notée ici")].map((label, i) => (
                  <li key={label} className="flex items-center gap-3 p-3.5 text-[15px]">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 font-semibold text-emerald-700">{i + 1}</span>
                    {label}
                  </li>
                ))}
              </ol>
            </section>
            <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Historique")}</h2>
            {data.handovers.length === 0 && <p className={`${card} p-4 text-center text-[13px] text-stone-500`}>{t("Aucune remise pour l'instant.")}</p>}
            {data.handovers.length > 0 && (
              <section className={card}>
                <ul className="divide-y divide-stone-100">
                  {data.handovers.map((h) => (
                    <li key={h.id} className="flex justify-between px-4 py-3 text-sm">
                      <span>
                        {when(h.createdAt)} · {t("{n} course(s)", { n: h.orders })}
                      </span>
                      <span className="font-semibold">{fcfa(h.amount)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
