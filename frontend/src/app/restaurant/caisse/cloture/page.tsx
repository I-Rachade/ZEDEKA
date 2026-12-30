"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { button, buttonGhost, ErrorNote, input, Loading, PageHeader } from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { fcfa } from "@/lib/api";
import { restaurantFetch } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../../useRestaurant";

type Closing = { openingFloat: number; cashSales: number; countedCash: number; gap: number; note: string | null; closedBy: string; updatedAt: string };
type Report = {
  day: string;
  tickets: number;
  cashSales: number;
  byCashier: { name: string; tickets: number; total: number }[];
  unpaid: { count: number; total: number };
  closing: Closing | null;
};

// Lomé vit à l'heure UTC : le jour de la caisse est le jour UTC.
const todayUtc = () => new Date().toISOString().slice(0, 10);
const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
const amount = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v.replace(/\s/g, "")))));

// Clôture de caisse du soir (plan 2027, module K) : encaissé au comptoir par personne, commandes encore à encaisser,
// puis fond de caisse et comptage du tiroir. L'écart se voit tout de suite ; la clôture s'imprime.
export default function CashClosingPage() {
  const [day, setDay] = useState("");
  useEffect(() => setDay(todayUtc()), []);
  const report = useRestaurant<Report>(day ? `/cash-closing?day=${day}` : "/cash-closing");
  const action = useRestaurantAction();
  const [float, setFloat] = useState("");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const t = useT();
  const r = report.data;
  useEffect(() => {
    setFloat(r?.closing ? String(r.closing.openingFloat) : "");
    setCounted(r?.closing ? String(r.closing.countedCash) : "");
    setNote(r?.closing?.note ?? "");
  }, [r?.day, r?.closing]);

  if (report.error) return <ErrorNote message={report.error} />;
  if (!r) return <Loading />;

  const f = amount(float) ?? 0;
  const c = amount(counted);
  const expected = f + r.cashSales;
  const gap = c === null ? null : c - expected;
  const close = async () => {
    setSaving(true);
    await action.run(async () => {
      await restaurantFetch("/cash-closing", { method: "POST", body: { day: r.day, openingFloat: f, countedCash: c ?? 0, note: note.trim() || undefined } });
      await report.reload();
    });
    setSaving(false);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="print:hidden">
        <PageHeader
          icon="wallet"
          title="Clôture de caisse"
          description="Le soir : ce que chacun a encaissé au comptoir, puis le comptage du tiroir. L'écart s'affiche tout de suite."
          actions={
            <Link href="/restaurant/caisse" className={buttonGhost}>
              {t("Retour à la caisse")}
            </Link>
          }
        />
        <ErrorNote message={action.error} />
      </div>

      <section className="flex flex-wrap items-end gap-3 print:hidden">
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">{t("Jour")}</span>
          <input type="date" value={day} max={todayUtc()} onChange={(e) => e.target.value && setDay(e.target.value)} className={input} />
        </label>
      </section>

      <section className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
        <p className="font-semibold text-ink">{t("Encaissé au comptoir le {day}", { day: shortDay(r.day) })}</p>
        {r.byCashier.length === 0 ? (
          <p className="text-sm text-stone-500">{t("Aucun encaissement ce jour-là.")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-stone-500">
              <tr>
                <th className="py-1 font-normal">{t("Qui a encaissé")}</th>
                <th className="py-1 text-right font-normal">{t("Tickets")}</th>
                <th className="py-1 text-right font-normal">{t("Espèces")}</th>
              </tr>
            </thead>
            <tbody>
              {r.byCashier.map((l) => (
                <tr key={l.name} className="border-t border-stone-100">
                  <td className="py-1.5">{l.name === "Sans nom" ? t("Sans nom") : l.name}</td>
                  <td className="py-1.5 text-right tabular-nums">{l.tickets}</td>
                  <td className="py-1.5 text-right tabular-nums">{fcfa(l.total)}</td>
                </tr>
              ))}
              <tr className="border-t border-stone-300 font-semibold">
                <td className="py-1.5">{t("Total")}</td>
                <td className="py-1.5 text-right tabular-nums">{r.tickets}</td>
                <td className="py-1.5 text-right tabular-nums">{fcfa(r.cashSales)}</td>
              </tr>
            </tbody>
          </table>
        )}
        {r.unpaid.count > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {t("{n} commande(s) du comptoir pas encore encaissée(s) : {total}.", { n: r.unpaid.count, total: fcfa(r.unpaid.total) })}
          </p>
        )}
      </section>

      <section className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
        <p className="font-semibold text-ink">{t("Comptage du tiroir")}</p>
        <div className="grid gap-3 sm:grid-cols-2 print:hidden">
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">{t("Fond de caisse du matin (FCFA)")}</span>
            <input inputMode="numeric" value={float} onChange={(e) => setFloat(e.target.value)} className={input} placeholder="0" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">{t("Espèces comptées ce soir (FCFA)")}</span>
            <input inputMode="numeric" value={counted} onChange={(e) => setCounted(e.target.value)} className={input} />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-stone-600">{t("Remarque (facultatif)")}</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={input} />
          </label>
        </div>
        <dl className="grid grid-cols-2 gap-y-1 text-sm">
          <dt className="text-stone-600">{t("Attendu dans le tiroir")}</dt>
          <dd className="text-right tabular-nums">{fcfa(expected)}</dd>
          <dt className="text-stone-600">{t("Compté")}</dt>
          <dd className="text-right tabular-nums">{c === null ? "–" : fcfa(c)}</dd>
          <dt className="font-semibold">{t("Écart")}</dt>
          <dd className={`text-right font-semibold tabular-nums ${gap === null || gap === 0 ? "text-ink" : gap < 0 ? "text-red-700" : "text-amber-700"}`}>
            {gap === null ? "–" : gap === 0 ? t("Caisse juste") : `${gap > 0 ? "+" : "−"}${fcfa(Math.abs(gap))}`}
          </dd>
        </dl>
        {r.closing && (
          <p className="text-xs text-stone-500">
            {t("Clôturée par {name} à {time}.", { name: r.closing.closedBy, time: r.closing.updatedAt.slice(11, 16) })}
          </p>
        )}
        <div className="flex flex-wrap gap-2 print:hidden">
          <button onClick={close} disabled={c === null || saving} className={button}>
            <Icon name="check" className="h-4 w-4" /> {r.closing ? t("Mettre à jour la clôture") : t("Clôturer la caisse")}
          </button>
          {r.closing && (
            <button onClick={() => window.print()} className={buttonGhost}>
              <Icon name="print" className="h-4 w-4" /> {t("Imprimer")}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
