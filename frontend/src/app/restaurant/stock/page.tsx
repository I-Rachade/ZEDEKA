"use client";

import { useMemo, useState } from "react";
import { button, buttonGhost, Card, Empty, ErrorNote, input, Loading, PageHeader, StatTile, Tabs } from "@/components/panel/ui";
import { fcfa } from "@/lib/api";
import { useI18n, useT } from "@/lib/i18n/client";
import { restaurantFetch } from "@/lib/restaurant";
import { useRestaurantRole } from "../RestaurantRole";
import { useRestaurant } from "../useRestaurant";

// Stock complet des plats et articles (restaurants et boutiques, choix du 29 décembre 2026) : entrées de marchandise
// avec le prix d'achat, pertes, inventaire, alertes de stock bas, historique et valeur du stock. La même page marche
// sur le téléphone, la tablette, la caisse et l'ordinateur, en ligne comme sur le serveur local sans Internet : chaque
// mouvement est ensuite envoyé au cloud (src/menuStock.ts de l'API).

type Item = { id: string; name: string; category: string; price: number; stock: number | null; costPrice: number | null; stockAlertAt: number | null; available: boolean; low: boolean };
type Move = { id: string; kind: string; quantity: number; stockAfter: number | null; unitCost: number | null; note: string | null; by: string | null; orderId: string | null; createdAt: string; menuItem: { id: string; name: string } };
type Action = "RECEIPT" | "LOSS" | "INVENTORY";

const MOVE_LABEL: Record<string, string> = {
  RECEIPT: "Entrée de marchandise",
  LOSS: "Perte",
  INVENTORY: "Inventaire",
  ADJUST: "Correction",
  SALE: "Vente",
  SALE_CANCEL: "Vente annulée",
  TRACK: "Stock suivi",
  UNTRACK: "Stock illimité",
};

export default function StockPage() {
  const t = useT();
  const role = useRestaurantRole();
  const { data: items, error, reload } = useRestaurant<Item[]>("/stock");
  const [tab, setTab] = useState<"items" | "history">("items");
  const [q, setQ] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const tracked = (items ?? []).filter((i) => i.stock !== null);
  const low = tracked.filter((i) => i.low);
  const value = tracked.reduce((s, i) => s + Math.max(0, i.stock ?? 0) * (i.costPrice ?? 0), 0);
  const missingCost = tracked.filter((i) => i.costPrice === null).length;

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (items ?? []).filter((i) => (!onlyLow || i.low) && (!s || i.name.toLowerCase().includes(s) || i.category.toLowerCase().includes(s)));
  }, [items, q, onlyLow]);

  if (error && !items) return <ErrorNote message={error} />;
  if (!items) return <Loading />;

  return (
    <div className="space-y-4">
      <PageHeader icon="box" title="Stock" description={t("Entrées, pertes, inventaire et alertes. Marche aussi sans Internet sur le serveur local.")} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Articles suivis" value={tracked.length} hint={t("sur {n}", { n: items.length })} />
        <StatTile label="Stock bas ou épuisé" value={low.length} />
        <StatTile label="Valeur du stock" value={fcfa(value)} hint={missingCost ? t("{n} sans prix d'achat", { n: missingCost }) : "au prix d'achat"} />
        <StatTile label="Unités en stock" value={tracked.reduce((s, i) => s + Math.max(0, i.stock ?? 0), 0)} />
      </div>
      <Tabs
        tabs={[
          { value: "items", label: "Articles", count: items.length },
          { value: "history", label: "Historique" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "history" ? (
        <History />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher un article")} aria-label={t("Chercher un article")} className={`${input} max-w-sm`} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
              {t("Seulement le stock bas")}
            </label>
          </div>
          <Card>
            {shown.length === 0 ? (
              <Empty>Aucun article.</Empty>
            ) : (
              <ul className="divide-y divide-stone-100">
                {shown.map((i) => (
                  <li key={i.id} className="py-2">
                    <button type="button" onClick={() => setOpenId(openId === i.id ? null : i.id)} className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={openId === i.id}>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{i.name}</span>
                        <span className="block text-xs text-stone-500">
                          {i.category}
                          {i.costPrice !== null && ` · ${t("achat {p}", { p: fcfa(i.costPrice) })}`}
                          {i.stockAlertAt !== null && ` · ${t("alerte à {n}", { n: i.stockAlertAt })}`}
                        </span>
                      </span>
                      <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold tabular-nums ${i.stock === null ? "bg-stone-100 text-stone-500" : i.low ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>
                        {i.stock === null ? t("Illimité") : i.stock}
                      </span>
                    </button>
                    {openId === i.id && (
                      <ItemPanel
                        item={i}
                        canSettle={role === "OWNER" || role === "MANAGER"}
                        onDone={async () => {
                          await reload();
                        }}
                      />
                    )}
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

function ItemPanel({ item, canSettle, onDone }: { item: Item; canSettle: boolean; onDone: () => Promise<void> }) {
  const t = useT();
  const [action, setAction] = useState<Action>("RECEIPT");
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState(item.costPrice?.toString() ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [startQty, setStartQty] = useState("");
  const [alertAt, setAlertAt] = useState(item.stockAlertAt?.toString() ?? "");
  const [costSetting, setCostSetting] = useState(item.costPrice?.toString() ?? "");

  const run = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fn();
      setDone(message);
      setQty("");
      setNote("");
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Erreur, réessayez"));
    } finally {
      setBusy(false);
    }
  };

  const num = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v))));

  if (item.stock === null) {
    return (
      <div className="mt-3 rounded-xl bg-stone-50 p-3">
        <p className="mb-2 text-sm text-stone-600">{t("Le stock de cet article n'est pas suivi : il se vend sans limite. Comptez ce que vous avez pour commencer.")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            {t("Quantité en stock")}
            <input type="number" min={0} inputMode="numeric" value={startQty} onChange={(e) => setStartQty(e.target.value)} className={`${input} mt-1 w-32`} />
          </label>
          <button type="button" className={button} disabled={busy || num(startQty) === null} onClick={() => run(() => restaurantFetch(`/stock/${item.id}`, { method: "PATCH", body: { stock: num(startQty) } }), t("Stock suivi"))}>
            {t("Suivre le stock")}
          </button>
        </div>
        <ErrorNote message={error} />
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-stone-50 p-3">
      <div className="flex flex-wrap gap-1">
        {(["RECEIPT", "LOSS", "INVENTORY"] as Action[]).map((a) => (
          <button key={a} type="button" onClick={() => setAction(a)} className={`${buttonGhost} ${action === a ? "border-emerald-600 bg-emerald-50 font-semibold text-emerald-800" : ""}`}>
            {t(MOVE_LABEL[a])}
          </button>
        ))}
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const n = num(qty);
          if (n === null) return;
          const body =
            action === "INVENTORY"
              ? { kind: action, counted: n, note: note || null }
              : { kind: action, quantity: n, note: note || null, ...(action === "RECEIPT" ? { unitCost: num(cost) } : {}) };
          void run(() => restaurantFetch(`/stock/${item.id}/moves`, { method: "POST", body }), t("Enregistré"));
        }}
      >
        <label className="text-sm">
          {action === "INVENTORY" ? t("Quantité comptée") : t("Quantité")}
          <input type="number" min={0} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className={`${input} mt-1 w-28`} required />
        </label>
        {action === "RECEIPT" && (
          <label className="text-sm">
            {t("Prix d'achat unitaire")}
            <input type="number" min={0} inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} className={`${input} mt-1 w-32`} placeholder="FCFA" />
          </label>
        )}
        <label className="min-w-40 flex-1 text-sm">
          {action === "LOSS" ? t("Raison (casse, périmé…)") : t("Note (facultatif)")}
          <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} className={`${input} mt-1`} />
        </label>
        <button type="submit" className={button} disabled={busy || qty === ""}>
          {t("Enregistrer")}
        </button>
      </form>
      {action === "INVENTORY" && <p className="text-xs text-stone-500">{t("Le stock prend la quantité comptée ; l'écart est gardé dans l'historique.")}</p>}

      {canSettle && (
        <details className="text-sm">
          <summary className="cursor-pointer text-stone-600">{t("Réglages du stock")}</summary>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label>
              {t("Prix d'achat")}
              <input type="number" min={0} value={costSetting} onChange={(e) => setCostSetting(e.target.value)} className={`${input} mt-1 w-32`} placeholder="FCFA" />
            </label>
            <label>
              {t("Alerte à partir de")}
              <input type="number" min={0} value={alertAt} onChange={(e) => setAlertAt(e.target.value)} className={`${input} mt-1 w-28`} />
            </label>
            <button type="button" className={buttonGhost} disabled={busy} onClick={() => run(() => restaurantFetch(`/stock/${item.id}`, { method: "PATCH", body: { costPrice: num(costSetting), stockAlertAt: num(alertAt) } }), t("Enregistré"))}>
              {t("Enregistrer")}
            </button>
            <button type="button" className={buttonGhost} disabled={busy} onClick={() => run(() => restaurantFetch(`/stock/${item.id}`, { method: "PATCH", body: { stock: null } }), t("Stock illimité"))}>
              {t("Ne plus suivre le stock")}
            </button>
          </div>
        </details>
      )}
      {done && <p className="text-sm font-semibold text-emerald-700">{done}</p>}
      <ErrorNote message={error} />
      <History itemId={item.id} compact />
    </div>
  );
}

function History({ itemId, compact }: { itemId?: string; compact?: boolean }) {
  const t = useT();
  const { locale } = useI18n();
  const { data, error } = useRestaurant<Move[]>(`/stock/moves${itemId ? `?itemId=${encodeURIComponent(itemId)}` : ""}`);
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
                {!itemId && <span className="text-stone-500"> · {m.menuItem.name}</span>}
              </span>
              <span className="block text-xs text-stone-500">
                {when(m.createdAt)}
                {m.by && ` · ${m.by}`}
                {m.unitCost !== null && ` · ${t("achat {p}", { p: fcfa(m.unitCost) })}`}
                {m.note && ` · ${m.note}`}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className={`block font-bold ${m.quantity > 0 ? "text-emerald-700" : m.quantity < 0 ? "text-red-700" : "text-stone-500"}`}>{m.kind === "UNTRACK" ? "—" : m.quantity > 0 ? `+${m.quantity}` : m.quantity}</span>
              {m.stockAfter !== null && <span className="block text-xs text-stone-500">{t("reste {n}", { n: m.stockAfter })}</span>}
            </span>
          </li>
        ))}
      </ul>
    );
  return compact ? body : <Card>{body}</Card>;
}
