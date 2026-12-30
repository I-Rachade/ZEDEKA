"use client";

import { useEffect, useState } from "react";
import { button, ErrorNote, input, Loading, PageHeader } from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { fcfa } from "@/lib/api";
import { restaurantFetch } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";

type Category = "MARCHE" | "GAZ" | "SALAIRES" | "LOYER" | "TRANSPORT" | "AUTRE";
type Expense = { id: string; category: Category; label: string | null; amount: number; createdBy: string; createdAt: string };
type Report = {
  day: string;
  orders: number;
  gross: number;
  net: number;
  spent: number;
  left: number;
  byCategory: { category: Category; amount: number }[];
  expenses: Expense[];
};

const CATEGORIES: { key: Category; label: string }[] = [
  { key: "MARCHE", label: "Marché, ingrédients" },
  { key: "GAZ", label: "Gaz, charbon, électricité" },
  { key: "SALAIRES", label: "Salaires" },
  { key: "LOYER", label: "Loyer" },
  { key: "TRANSPORT", label: "Transport" },
  { key: "AUTRE", label: "Autre" },
];
const labelOf = (c: Category) => CATEGORIES.find((x) => x.key === c)?.label ?? c;
// Lomé vit à l'heure UTC : le jour est le jour UTC.
const todayUtc = () => new Date().toISOString().slice(0, 10);

// Dépenses du commerce (plan 2027, module R) : le gérant note ce qu'il a dépensé dans la journée et voit ce qui reste
// des ventes. Ces chiffres restent privés au commerce.
export default function ExpensesPage() {
  const [day, setDay] = useState("");
  useEffect(() => setDay(todayUtc()), []);
  const report = useRestaurant<Report>(day ? `/expenses?day=${day}` : "/expenses");
  const action = useRestaurantAction();
  const [category, setCategory] = useState<Category>("MARCHE");
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const t = useT();
  const r = report.data;

  if (report.error) return <ErrorNote message={report.error} />;
  if (!r) return <Loading />;

  const value = Math.round(Number(amount.replace(/\s/g, "")));
  const add = () =>
    action.run(async () => {
      await restaurantFetch("/expenses", { method: "POST", body: { day: r.day, category, amount: value, label: label.trim() || undefined } });
      setAmount("");
      setLabel("");
      await report.reload();
    });
  const remove = (id: string) =>
    action.run(async () => {
      await restaurantFetch(`/expenses/${id}`, { method: "DELETE" });
      await report.reload();
    });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        icon="wallet"
        title="Dépenses et bénéfice"
        description="Notez ce que vous dépensez dans la journée (marché, gaz, salaires…). Zedeka calcule ce qui reste de vos ventes. Ces chiffres restent privés."
      />
      <ErrorNote message={action.error} />

      <label className="block text-sm">
        <span className="mb-1 block text-stone-600">{t("Jour")}</span>
        <input type="date" value={day} max={todayUtc()} onChange={(e) => e.target.value && setDay(e.target.value)} className={input} />
      </label>

      <section className="grid grid-cols-3 gap-2" aria-label={t("Résultat du jour")}>
        <Tile label={t("Ventes nettes")} value={fcfa(r.net)} hint={t("{n} commande(s)", { n: r.orders })} />
        <Tile label={t("Dépenses")} value={fcfa(r.spent)} />
        <Tile label={t("Reste")} value={fcfa(r.left)} tone={r.left < 0 ? "text-red-700" : "text-emerald-700"} />
      </section>
      <p className="text-xs text-stone-500">{t("Ventes nettes : plats vendus, moins la commission Zedeka et les codes promo que vous payez.")}</p>

      <section className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
        <p className="font-semibold text-ink">{t("Ajouter une dépense")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">{t("Catégorie")}</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as Category)} className={input}>
              {CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {t(c.label)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">{t("Montant (FCFA)")}</span>
            <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={input} />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-stone-600">{t("Détail (facultatif)")}</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} className={input} placeholder={t("ex. 2 sacs de riz")} />
          </label>
        </div>
        <button onClick={add} disabled={!(value > 0)} className={button}>
          <Icon name="plus" className="h-4 w-4" /> {t("Ajouter")}
        </button>
      </section>

      <section className="space-y-2 rounded-2xl border border-stone-200 bg-surface p-4">
        <p className="font-semibold text-ink">{t("Dépenses du jour")}</p>
        {r.expenses.length === 0 ? (
          <p className="text-sm text-stone-500">{t("Aucune dépense notée ce jour-là.")}</p>
        ) : (
          <ul className="divide-y divide-stone-100 text-sm">
            {r.expenses.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t(labelOf(e.category))}</p>
                  <p className="truncate text-stone-500">{[e.label, e.createdBy].filter(Boolean).join(" · ")}</p>
                </div>
                <span className="tabular-nums">{fcfa(e.amount)}</span>
                <button onClick={() => remove(e.id)} aria-label={t("Supprimer")} className="grid h-9 w-9 place-items-center rounded-full text-stone-500 hover:bg-stone-100">
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value, hint, tone = "text-ink" }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-surface p-3">
      <p className="text-xs text-stone-500">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${tone}`}>{value}</p>
      {hint && <p className="text-xs text-stone-500">{hint}</p>}
    </div>
  );
}
