"use client";

import { useMemo, useState } from "react";
import { button, buttonGhost, Card, Empty, ErrorNote, input, Loading, PageHeader, StatTile, Tabs } from "@/components/panel/ui";
import { fcfa } from "@/lib/api";
import { useI18n, useT } from "@/lib/i18n/client";
import { restaurantFetch, type Menu } from "@/lib/restaurant";
import { useRestaurantRole } from "../RestaurantRole";
import { useRestaurant } from "../useRestaurant";

// Stock de cuisine (module à activer, étape 1 du plan du 29 décembre 2026) : ingrédients comptés en kg, en litres ou
// à la pièce (huile, œufs, farine, spaghetti…). On note les achats (aussi en sacs, plateaux ou bidons), ce qui part
// en cuisine, les pertes et l'inventaire ; le bilan montre ce que la cuisine a coûté à côté des ventes. Même page sur
// le téléphone, la caisse et l'ordinateur, en ligne comme sur le serveur local (src/kitchenStock.ts de l'API).
// Étape 2, facultative plat par plat : la recette d'un plat (150 g de spaghetti, 2 cl d'huile, 2 œufs). Chaque plat
// vendu retire alors ses ingrédients tout seul, le coût de revient et la marge apparaissent, et l'inventaire montre
// l'écart entre ce qui devrait rester et ce qui reste vraiment.

type Unit = "kg" | "L" | "piece";
type Ingredient = { id: string; name: string; unit: Unit; quantity: number; alertAt: number | null; costPrice: number | null; packLabel: string | null; packSize: number | null; low: boolean };
type Move = {
  id: string;
  kind: string;
  quantity: number;
  stockAfter: number | null;
  unitCost: number | null;
  totalCost: number | null;
  supplier: string | null;
  note: string | null;
  by: string | null;
  createdAt: string;
  ingredient: { id: string; name: string; unit: Unit };
};
type Report = {
  lines: { id: string; name: string; unit: Unit; purchased: number; purchaseCost: number; kitchen: number; kitchenCost: number; sold: number; soldCost: number; lost: number; lossCost: number; gap: number; gapCost: number }[];
  daily: { date: string; kitchenCost: number; soldCost: number; lossCost: number; purchaseCost: number; sales: number }[];
  total: { kitchenCost: number; soldCost: number; lossCost: number; purchaseCost: number; sales: number };
  gapCost: number;
};
type Action = "PURCHASE" | "KITCHEN" | "LOSS" | "INVENTORY";
type Dish = {
  menuItemId: string;
  name: string;
  price: number;
  cost: number;
  margin: number | null;
  missingPrice: boolean;
  lines: { id: string; ingredientId: string; name: string; unit: Unit; quantity: number; cost: number | null }[];
};

const UNIT_LABEL: Record<Unit, string> = { kg: "kg", L: "L", piece: "pièce(s)" };
const MOVE_LABEL: Record<string, string> = {
  START: "Stock de départ",
  PURCHASE: "Achat",
  KITCHEN: "Sortie vers la cuisine",
  LOSS: "Perte",
  INVENTORY: "Inventaire",
  ADJUST: "Correction",
  SALE: "Plats vendus (recette)",
  SALE_CANCEL: "Plats rendus (annulation)",
};
// Recettes : quantités saisies dans la petite unité (150 g, 2 cl), gardées dans l'unité de l'ingrédient.
const SMALL: Record<Unit, { label: string; factor: number }> = { kg: { label: "g", factor: 1000 }, L: { label: "cl", factor: 100 }, piece: { label: "pièce(s)", factor: 1 } };
const ACTIONS: Action[] = ["PURCHASE", "KITCHEN", "LOSS", "INVENTORY"];

// 2,5 au lieu de 2.5 ; jamais plus de 3 décimales.
function useQty() {
  const { locale } = useI18n();
  return (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 3 });
}
const parseNum = (v: string) => {
  const n = Number(v.replace(",", ".").trim());
  return v.trim() === "" || !Number.isFinite(n) ? null : n;
};

export default function KitchenStockPage() {
  const t = useT();
  const role = useRestaurantRole();
  const manager = role === "OWNER" || role === "MANAGER";
  const qty = useQty();
  const { data: items, error, reload } = useRestaurant<Ingredient[]>("/kitchen-stock");
  const [tab, setTab] = useState<"items" | "recipes" | "history" | "report">("items");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const low = (items ?? []).filter((i) => i.low);
  const value = (items ?? []).reduce((s, i) => s + Math.max(0, i.quantity) * (i.costPrice ?? 0), 0);
  const missingCost = (items ?? []).filter((i) => i.costPrice === null).length;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (items ?? []).filter((i) => !s || i.name.toLowerCase().includes(s));
  }, [items, q]);

  if (error && !items) return <ErrorNote message={error} />;
  if (!items) return <Loading />;

  return (
    <div className="space-y-4">
      <PageHeader icon="box" title="Stock cuisine" description={t("Huile, œufs, farine, spaghetti… Achats, sorties vers la cuisine, pertes et inventaire. Marche aussi sans Internet.")} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatTile label="Ingrédients" value={items.length} />
        <StatTile label="Bientôt vides" value={low.length} />
        <StatTile label="Valeur du stock" value={fcfa(value)} hint={missingCost ? t("{n} sans prix d'achat", { n: missingCost }) : "au prix d'achat"} />
      </div>
      <Tabs
        tabs={[
          { value: "items", label: "Ingrédients", count: items.length },
          ...(manager ? [{ value: "recipes" as const, label: "Recettes" }] : []),
          { value: "history", label: "Historique" },
          ...(manager ? [{ value: "report" as const, label: "Bilan" }] : []),
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "history" && <History />}
      {tab === "report" && manager && <ReportView />}
      {tab === "recipes" && manager && <Recipes ingredients={items} onSaved={reload} />}
      {tab === "items" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher un ingrédient")} aria-label={t("Chercher un ingrédient")} className={`${input} max-w-sm`} />
            {manager && (
              <button type="button" className={button} onClick={() => setAdding((a) => !a)}>
                {t("Ajouter un ingrédient")}
              </button>
            )}
          </div>
          {adding && manager && (
            <NewIngredient
              onDone={async () => {
                setAdding(false);
                await reload();
              }}
            />
          )}
          <Card>
            {shown.length === 0 ? (
              <Empty>{"Aucun ingrédient. Ajoutez l'huile, les œufs, la farine… avec ce que vous avez en stock."}</Empty>
            ) : (
              <ul className="divide-y divide-stone-100">
                {shown.map((i) => (
                  <li key={i.id} className="py-2">
                    <button type="button" onClick={() => setOpenId(openId === i.id ? null : i.id)} className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={openId === i.id}>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{i.name}</span>
                        <span className="block text-xs text-stone-500">
                          {i.costPrice !== null && t("{p} le {u}", { p: fcfa(i.costPrice), u: t(UNIT_LABEL[i.unit]) })}
                          {i.packLabel && i.packSize && ` · ${i.packLabel} = ${qty(i.packSize)} ${t(UNIT_LABEL[i.unit])}`}
                          {i.alertAt !== null && ` · ${t("alerte à {n}", { n: qty(i.alertAt) })}`}
                        </span>
                      </span>
                      <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold tabular-nums ${i.low ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>
                        {qty(i.quantity)} {t(UNIT_LABEL[i.unit])}
                      </span>
                    </button>
                    {openId === i.id && <IngredientPanel item={i} manager={manager} onDone={reload} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function NewIngredient({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const [name, setName] = useState("");
  const [unit, setUnit] = useState<Unit>("kg");
  const [quantity, setQuantity] = useState("");
  const [alertAt, setAlertAt] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [packLabel, setPackLabel] = useState("");
  const [packSize, setPackSize] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card>
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const cost = parseNum(costPrice);
            await restaurantFetch("/kitchen-stock", {
              method: "POST",
              body: {
                name,
                unit,
                quantity: Math.max(0, parseNum(quantity) ?? 0),
                alertAt: parseNum(alertAt),
                costPrice: cost === null ? null : Math.round(cost),
                packLabel: packLabel.trim() || null,
                packSize: parseNum(packSize),
              },
            });
            await onDone();
          } catch (err) {
            setError(err instanceof Error ? err.message : t("Erreur, réessayez"));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="text-sm">
          {t("Nom")}
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} required placeholder={t("Huile, œufs, farine…")} className={`${input} mt-1`} />
        </label>
        <label className="text-sm">
          {t("Compté en")}
          <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)} className={`${input} mt-1`}>
            <option value="kg">{t("kilos (kg)")}</option>
            <option value="L">{t("litres (L)")}</option>
            <option value="piece">{t("pièces")}</option>
          </select>
        </label>
        <label className="text-sm">
          {t("Quantité en stock aujourd'hui")}
          <input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={`${input} mt-1`} placeholder="0" />
        </label>
        <label className="text-sm">
          {t("Alerte à partir de")}
          <input inputMode="decimal" value={alertAt} onChange={(e) => setAlertAt(e.target.value)} className={`${input} mt-1`} />
        </label>
        <label className="text-sm">
          {t("Prix d'achat d'une unité")}
          <input inputMode="numeric" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} className={`${input} mt-1`} placeholder="FCFA" />
        </label>
        <label className="text-sm">
          {t("Acheté par (facultatif)")}
          <input value={packLabel} onChange={(e) => setPackLabel(e.target.value.slice(0, 30))} className={`${input} mt-1`} placeholder={t("sac, plateau, bidon…")} />
        </label>
        <label className="text-sm">
          {t("Contenu d'un conditionnement")}
          <input inputMode="decimal" value={packSize} onChange={(e) => setPackSize(e.target.value)} className={`${input} mt-1`} placeholder={t("ex. 25 pour un sac de 25 kg")} />
        </label>
        <div className="flex items-end">
          <button type="submit" className={button} disabled={busy || !name.trim()}>
            {t("Ajouter")}
          </button>
        </div>
      </form>
      <ErrorNote message={error} />
    </Card>
  );
}

function IngredientPanel({ item, manager, onDone }: { item: Ingredient; manager: boolean; onDone: () => Promise<unknown> }) {
  const t = useT();
  const qty = useQty();
  const unit = t(UNIT_LABEL[item.unit]);
  const [action, setAction] = useState<Action>("KITCHEN");
  const [amount, setAmount] = useState("");
  const [byPack, setByPack] = useState(!!item.packSize);
  const [total, setTotal] = useState("");
  const [supplier, setSupplier] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [alertAt, setAlertAt] = useState(item.alertAt?.toString() ?? "");
  const [packLabel, setPackLabel] = useState(item.packLabel ?? "");
  const [packSize, setPackSize] = useState(item.packSize?.toString() ?? "");
  const [costPrice, setCostPrice] = useState(item.costPrice?.toString() ?? "");

  const run = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fn();
      setDone(message);
      setAmount("");
      setTotal("");
      setNote("");
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Erreur, réessayez"));
    } finally {
      setBusy(false);
    }
  };
  const packs = action === "PURCHASE" && byPack && !!item.packSize;
  const n = parseNum(amount);

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-stone-50 p-3">
      <div className="flex flex-wrap gap-1">
        {ACTIONS.map((a) => (
          <button key={a} type="button" onClick={() => setAction(a)} className={`${buttonGhost} ${action === a ? "border-emerald-600 bg-emerald-50 font-semibold text-emerald-800" : ""}`}>
            {t(MOVE_LABEL[a])}
          </button>
        ))}
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (n === null || n < 0) return;
          const paid = parseNum(total);
          const body =
            action === "INVENTORY"
              ? { kind: action, counted: n, note: note || null }
              : {
                  kind: action,
                  ...(packs ? { packs: n } : { quantity: n }),
                  note: note || null,
                  ...(action === "PURCHASE" ? { totalCost: paid === null ? null : Math.round(paid), supplier: supplier || null } : {}),
                };
          void run(() => restaurantFetch(`/kitchen-stock/${item.id}/moves`, { method: "POST", body }), t("Enregistré"));
        }}
      >
        <label className="text-sm">
          {action === "INVENTORY" ? t("Quantité comptée ({u})", { u: unit }) : packs ? t("Nombre de {p}", { p: item.packLabel ?? t("conditionnements") }) : t("Quantité ({u})", { u: unit })}
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${input} mt-1 w-32`} required />
        </label>
        {action === "PURCHASE" && item.packSize && (
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={byPack} onChange={(e) => setByPack(e.target.checked)} />
            {t("En {p} de {n} {u}", { p: item.packLabel ?? t("conditionnements"), n: qty(item.packSize), u: unit })}
          </label>
        )}
        {action === "PURCHASE" && (
          <>
            <label className="text-sm">
              {t("Montant payé")}
              <input inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value)} className={`${input} mt-1 w-32`} placeholder="FCFA" />
            </label>
            <label className="text-sm">
              {t("Fournisseur")}
              <input value={supplier} onChange={(e) => setSupplier(e.target.value.slice(0, 60))} className={`${input} mt-1 w-40`} placeholder={t("facultatif")} />
            </label>
          </>
        )}
        <label className="min-w-40 flex-1 text-sm">
          {action === "LOSS" ? t("Raison (abîmé, périmé, renversé…)") : t("Note (facultatif)")}
          <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} className={`${input} mt-1`} />
        </label>
        <button type="submit" className={button} disabled={busy || n === null}>
          {t("Enregistrer")}
        </button>
      </form>
      {action === "KITCHEN" && <p className="text-xs text-stone-500">{t("Notez ce que vous donnez au cuisinier, par exemple le matin pour la journée.")}</p>}
      {action === "INVENTORY" && <p className="text-xs text-stone-500">{t("Comptez ce qui reste vraiment. Le stock prend ce chiffre ; l'écart est gardé dans le bilan.")}</p>}

      {manager && (
        <details className="text-sm">
          <summary className="cursor-pointer text-stone-600">{t("Réglages de l'ingrédient")}</summary>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label>
              {t("Prix d'achat d'une unité")}
              <input inputMode="numeric" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} className={`${input} mt-1 w-28`} placeholder="FCFA" />
            </label>
            <label>
              {t("Alerte à partir de")}
              <input inputMode="decimal" value={alertAt} onChange={(e) => setAlertAt(e.target.value)} className={`${input} mt-1 w-24`} />
            </label>
            <label>
              {t("Acheté par")}
              <input value={packLabel} onChange={(e) => setPackLabel(e.target.value.slice(0, 30))} className={`${input} mt-1 w-28`} placeholder={t("sac…")} />
            </label>
            <label>
              {t("Contenu ({u})", { u: unit })}
              <input inputMode="decimal" value={packSize} onChange={(e) => setPackSize(e.target.value)} className={`${input} mt-1 w-24`} />
            </label>
            <button
              type="button"
              className={buttonGhost}
              disabled={busy}
              onClick={() => {
                const cost = parseNum(costPrice);
                void run(
                  () =>
                    restaurantFetch(`/kitchen-stock/${item.id}`, {
                      method: "PATCH",
                      body: { costPrice: cost === null ? null : Math.round(cost), alertAt: parseNum(alertAt), packLabel: packLabel.trim() || null, packSize: parseNum(packSize) },
                    }),
                  t("Enregistré"),
                );
              }}
            >
              {t("Enregistrer")}
            </button>
            <button type="button" className={buttonGhost} disabled={busy} onClick={() => run(() => restaurantFetch(`/kitchen-stock/${item.id}`, { method: "PATCH", body: { active: false } }), t("Ingrédient retiré"))}>
              {t("Retirer l'ingrédient")}
            </button>
          </div>
        </details>
      )}
      {done && <p className="text-sm font-semibold text-emerald-700">{done}</p>}
      <ErrorNote message={error} />
      <History ingredientId={item.id} compact />
    </div>
  );
}

function History({ ingredientId, compact }: { ingredientId?: string; compact?: boolean }) {
  const t = useT();
  const qty = useQty();
  const { locale } = useI18n();
  const { data, error } = useRestaurant<Move[]>(`/kitchen-stock/moves${ingredientId ? `?ingredientId=${encodeURIComponent(ingredientId)}` : ""}`);
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
  if (error && !data) return <ErrorNote message={error} />;
  if (!data) return <Loading />;
  const rows = compact ? data.slice(0, 8) : data;
  const body =
    rows.length === 0 ? (
      <Empty>{"Aucun mouvement pour l'instant."}</Empty>
    ) : (
      <ul className="divide-y divide-stone-100 text-sm">
        {rows.map((m) => (
          <li key={m.id} className="flex items-start justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block font-medium">
                {t(MOVE_LABEL[m.kind] ?? m.kind)}
                {!ingredientId && <span className="text-stone-500"> · {m.ingredient.name}</span>}
              </span>
              <span className="block text-xs text-stone-500">
                {when(m.createdAt)}
                {m.by && ` · ${m.by}`}
                {m.totalCost !== null && ` · ${t("payé {p}", { p: fcfa(m.totalCost) })}`}
                {m.supplier && ` · ${m.supplier}`}
                {m.note && ` · ${m.note}`}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className={`block font-bold ${m.kind === "START" ? "text-stone-600" : m.quantity > 0 ? "text-emerald-700" : m.quantity < 0 ? "text-red-700" : "text-stone-500"}`}>
                {m.kind === "START" ? qty(m.quantity) : m.quantity > 0 ? `+${qty(m.quantity)}` : qty(m.quantity)} {t(UNIT_LABEL[m.ingredient.unit])}
              </span>
              {m.stockAfter !== null && <span className="block text-xs text-stone-500">{t("reste {n}", { n: qty(m.stockAfter) })}</span>}
            </span>
          </li>
        ))}
      </ul>
    );
  return compact ? body : <Card>{body}</Card>;
}

function ReportView() {
  const t = useT();
  const qty = useQty();
  const { locale } = useI18n();
  const [days, setDays] = useState(7);
  const { data, error } = useRestaurant<Report>(`/kitchen-stock/report?days=${days}`);
  const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "Africa/Lome" });
  const share = (cost: number, sales: number) => (sales > 0 ? `${Math.round((cost / sales) * 100)} %` : "—");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {[1, 7, 30].map((d) => (
          <button key={d} type="button" onClick={() => setDays(d)} className={`${buttonGhost} ${days === d ? "border-emerald-600 bg-emerald-50 font-semibold text-emerald-800" : ""}`}>
            {d === 1 ? t("Aujourd'hui") : t("{n} jours", { n: d })}
          </button>
        ))}
      </div>
      {error && !data ? (
        <ErrorNote message={error} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {data.total.soldCost !== 0 && (
              <StatTile label="Plats vendus (recettes)" value={fcfa(data.total.soldCost)} hint={t("{p} des ventes", { p: share(data.total.soldCost, data.total.sales) })} />
            )}
            <StatTile label="Parti en cuisine" value={fcfa(data.total.kitchenCost)} hint={t("{p} des ventes", { p: share(data.total.kitchenCost, data.total.sales) })} />
            <StatTile label="Pertes" value={fcfa(data.total.lossCost)} />
            <StatTile label="Écart d'inventaire" value={fcfa(data.gapCost)} hint={data.gapCost < 0 ? "manque" : data.gapCost > 0 ? "surplus" : undefined} />
            <StatTile label="Achats" value={fcfa(data.total.purchaseCost)} />
          </div>
          <Card title="Par ingrédient">
            {data.lines.length === 0 ? (
              <Empty>Aucun mouvement sur la période.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr>
                      <th className="py-1">{t("Ingrédient")}</th>
                      <th className="py-1 text-right">{t("Acheté")}</th>
                      <th className="py-1 text-right">{t("En cuisine")}</th>
                      <th className="py-1 text-right">{t("Vendu (recettes)")}</th>
                      <th className="py-1 text-right">{t("Perdu")}</th>
                      <th className="py-1 text-right">{t("Écart")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {data.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="py-1.5 font-medium">{l.name}</td>
                        <td className="py-1.5 text-right tabular-nums">
                          {qty(l.purchased)} {t(UNIT_LABEL[l.unit])}
                          <span className="block text-xs text-stone-500">{fcfa(l.purchaseCost)}</span>
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {qty(l.kitchen)} {t(UNIT_LABEL[l.unit])}
                          <span className="block text-xs text-stone-500">{fcfa(l.kitchenCost)}</span>
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {qty(l.sold)} {t(UNIT_LABEL[l.unit])}
                          <span className="block text-xs text-stone-500">{fcfa(l.soldCost)}</span>
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {qty(l.lost)} {t(UNIT_LABEL[l.unit])}
                          <span className="block text-xs text-stone-500">{fcfa(l.lossCost)}</span>
                        </td>
                        <td className={`py-1.5 text-right tabular-nums ${l.gap < 0 ? "text-red-700" : ""}`}>
                          {l.gap > 0 ? `+${qty(l.gap)}` : qty(l.gap)} {t(UNIT_LABEL[l.unit])}
                          <span className="block text-xs text-stone-500">{fcfa(l.gapCost)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Par jour">
            <ul className="divide-y divide-stone-100 text-sm">
              {data.daily
                .slice()
                .reverse()
                .map((d) => (
                  <li key={d.date} className="flex items-center justify-between gap-3 py-1.5">
                    <span>{dayLabel(d.date)}</span>
                    <span className="text-right tabular-nums">
                      {t("cuisine {c} · ventes {s}", { c: fcfa(d.kitchenCost + d.soldCost), s: fcfa(d.sales) })}
                      <span className="block text-xs text-stone-500">{share(d.kitchenCost + d.soldCost, d.sales)}</span>
                    </span>
                  </li>
                ))}
            </ul>
          </Card>
          <p className="text-xs text-stone-500">{t("Coût au dernier prix d'achat de chaque ingrédient. Un écart négatif veut dire qu'il manque du stock par rapport à ce qui a été noté.")}</p>
          {data.total.soldCost !== 0 && (
            <p className="text-xs text-stone-500">{t("Avec les recettes, l'écart d'inventaire compare ce qui devrait rester (achats moins plats vendus) avec ce qui reste vraiment : pertes, vol ou portions trop grosses.")}</p>
          )}
        </>
      )}
    </div>
  );
}

function Recipes({ ingredients, onSaved }: { ingredients: Ingredient[]; onSaved: () => Promise<void> }) {
  const t = useT();
  const menu = useRestaurant<Menu>("/menu");
  const { data: dishes, error, reload } = useRestaurant<Dish[]>("/kitchen-stock/recipes");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  if ((error && !dishes) || (menu.error && !menu.data)) return <ErrorNote message={error ?? menu.error} />;
  if (!dishes || !menu.data) return <Loading />;
  const byId = new Map(dishes.map((d) => [d.menuItemId, d]));
  const s = q.trim().toLowerCase();
  const items = menu.data.menuItems.filter((m) => !s || m.name.toLowerCase().includes(s)).sort((a, b) => Number(byId.has(b.id)) - Number(byId.has(a.id)) || a.name.localeCompare(b.name, "fr"));
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">
        {t("Facultatif, plat par plat. Avec une recette, chaque plat vendu retire ses ingrédients tout seul : plus besoin de noter les sorties de ces ingrédients.")}
      </p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher un plat")} aria-label={t("Chercher un plat")} className={`${input} max-w-sm`} />
      <Card>
        {items.length === 0 ? (
          <Empty>{"Aucun plat sur la carte."}</Empty>
        ) : (
          <ul className="divide-y divide-stone-100">
            {items.map((m) => {
              const d = byId.get(m.id);
              return (
                <li key={m.id} className="py-2">
                  <button type="button" onClick={() => setOpenId(openId === m.id ? null : m.id)} className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={openId === m.id}>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{m.name}</span>
                      <span className="block text-xs text-stone-500">{d ? d.lines.map((l) => l.name).join(", ") : t("Pas de recette")}</span>
                    </span>
                    {d ? (
                      <span className="shrink-0 text-right text-sm tabular-nums">
                        <span className="block font-bold">{t("coût {p}", { p: fcfa(d.cost) })}</span>
                        <span className={`block text-xs ${d.margin !== null && d.margin < 50 ? "text-red-700" : "text-emerald-700"}`}>
                          {d.missingPrice ? t("prix d'achat manquant") : d.margin !== null ? t("marge {n} %", { n: d.margin }) : ""}
                        </span>
                      </span>
                    ) : (
                      <span className="shrink-0 text-sm text-emerald-700">{t("Ajouter")}</span>
                    )}
                  </button>
                  {openId === m.id && (
                    <RecipeEditor
                      dish={d}
                      menuItemId={m.id}
                      ingredients={ingredients}
                      onSaved={async () => {
                        await reload();
                        await onSaved();
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

function RecipeEditor({ dish, menuItemId, ingredients, onSaved }: { dish: Dish | undefined; menuItemId: string; ingredients: Ingredient[]; onSaved: () => Promise<void> }) {
  const t = useT();
  const qty = useQty();
  const unitOf = (id: string) => ingredients.find((i) => i.id === id)?.unit ?? "piece";
  const [rows, setRows] = useState<{ ingredientId: string; amount: string }[]>(() =>
    (dish?.lines ?? []).map((l) => ({ ingredientId: l.ingredientId, amount: qty(l.quantity * SMALL[l.unit].factor) })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const free = ingredients.filter((i) => !rows.some((r) => r.ingredientId === i.id));
  const save = async (lines: { ingredientId: string; quantity: number }[]) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await restaurantFetch(`/kitchen-stock/recipes/${menuItemId}`, { method: "PUT", body: { lines } });
      setSaved(true);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Erreur, réessayez"));
    } finally {
      setBusy(false);
    }
  };
  if (ingredients.length === 0) return <p className="mt-2 text-sm text-stone-600">{t("Ajoutez d'abord vos ingrédients dans l'onglet Ingrédients.")}</p>;
  return (
    <form
      className="mt-3 space-y-2 rounded-xl bg-stone-50 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const lines = rows
          .map((r) => ({ ingredientId: r.ingredientId, quantity: (parseNum(r.amount) ?? 0) / SMALL[unitOf(r.ingredientId)].factor }))
          .filter((l) => l.quantity > 0);
        void save(lines);
      }}
    >
      <p className="text-xs text-stone-500">{t("Pour une portion. Pesez une fois une portion normale pour être juste.")}</p>
      {rows.map((r, i) => (
        <div key={r.ingredientId} className="flex max-w-lg items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{ingredients.find((x) => x.id === r.ingredientId)?.name}</span>
          <div className="w-24 shrink-0">
            <input
              inputMode="decimal"
              value={r.amount}
              onChange={(e) => setRows((all) => all.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))}
              aria-label={t("Quantité")}
              className={`${input} text-right`}
              required
            />
          </div>
          <span className="w-16 shrink-0 text-sm text-stone-600">{t(SMALL[unitOf(r.ingredientId)].label)}</span>
          <button type="button" className={buttonGhost} onClick={() => setRows((all) => all.filter((_, j) => j !== i))} aria-label={t("Retirer")}>
            ✕
          </button>
        </div>
      ))}
      {free.length > 0 && (
        <select
          className={`${input} max-w-xs`}
          value=""
          aria-label={t("Ajouter un ingrédient")}
          onChange={(e) => e.target.value && setRows((all) => [...all, { ingredientId: e.target.value, amount: "" }])}
        >
          <option value="">{t("+ Ajouter un ingrédient")}</option>
          {free.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={button} disabled={busy}>
          {busy ? t("Enregistrement…") : t("Enregistrer la recette")}
        </button>
        {dish && (
          <button type="button" className={buttonGhost} disabled={busy} onClick={() => void save([]).then(() => setRows([]))}>
            {t("Supprimer la recette")}
          </button>
        )}
        {saved && <span className="text-sm text-emerald-700">{t("Enregistré")}</span>}
      </div>
      <ErrorNote message={error} />
    </form>
  );
}
