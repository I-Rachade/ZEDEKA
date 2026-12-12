"use client";

import { useState } from "react";
import { button, buttonGhost, ErrorNote, input, Loading, PageHeader } from "@/components/panel/ui";
import { restaurantFetch } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";

type Product = { id: string; name: string; price: number; category: string; stock: number | null; variants: { id: string; name: string; price: number }[]; options: { name: string; values: string[] }[] };
type Line = { menuItemId: string; quantity: number; variantId?: string; choices?: string[]; note?: string };
type Cart = {
  id: string;
  code: string;
  buyer: string;
  buyerPhone: string | null;
  invitedAt: string | null;
  inviteError: string | null;
  items: Line[];
  amount: number;
  status: "OPEN" | "ORDERED" | "CANCELLED";
  orderCode: string | null;
  createdAt: string;
};
type Session = { id: string; title: string | null; tiktokHandle: string | null; itemIds: string[]; startedAt: string };
type Terms = { mode: "COMMISSION" | "FIXED"; commissionRate: number; monthlyFee: number | null };
type LiveView = { terms: Terms; whatsapp: string; inviteReady: boolean; session: Session | null; carts: Cart[]; products: Product[] };
type Report = { totals: { carts: number; ordered: number; orderedAmount: number; open: number; openAmount: number; cancelled: number }; ordered: Cart[]; waitingWithPhone: Cart[]; toFollowUp: Cart[] };

const fcfa = (n: number) => `${n.toLocaleString("fr-FR").replace(/[  ]/g, " ")} F`;
// 22878278744 → +228 78 27 87 44
const prettyPhone = (digits: string) => (digits.length === 11 && digits.startsWith("228") ? `+228 ${digits.slice(3).replace(/(\d{2})(?=\d)/g, "$1 ")}` : `+${digits}`);

const STATUS: Record<Cart["status"], { label: string; tone: string }> = {
  OPEN: { label: "En attente", tone: "bg-amber-100 text-amber-900" },
  ORDERED: { label: "Commandé", tone: "bg-emerald-100 text-emerald-800" },
  CANCELLED: { label: "Annulé", tone: "bg-stone-200 text-stone-600" },
};

// Vente en live : pendant son live TikTok, le commerce note chaque acheteur et ses articles. Chaque panier a un code
// (ZK1234) que le vendeur lit à l'antenne ; le client l'écrit au WhatsApp de Zedeka, qui demande l'adresse et livre.
export default function LivePage() {
  const { data, error, reload } = useRestaurant<LiveView>("/live-sales");
  const action = useRestaurantAction();
  const t = useT();
  const [setup, setSetup] = useState({ title: "", tiktokHandle: "", itemIds: [] as string[] });
  const [buyer, setBuyer] = useState({ name: "", phone: "", consent: false });
  const [lines, setLines] = useState<Line[]>([]);
  const [last, setLast] = useState<Cart | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  const { session, products, terms } = data;
  const byId = (id: string) => products.find((p) => p.id === id);
  const today = session ? products.filter((p) => session.itemIds.length === 0 || session.itemIds.includes(p.id)) : [];
  const wa = prettyPhone(data.whatsapp);
  const tariff =
    terms.mode === "FIXED"
      ? t("Tarif : forfait de {fee} par mois.", { fee: terms.monthlyFee !== null ? fcfa(terms.monthlyFee) : t("à confirmer") })
      : t("Tarif : {rate} % des ventes commandées via le live.", { rate: terms.commissionRate });

  const start = (e: React.FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await restaurantFetch("/live-sales/sessions", { method: "POST", body: { title: setup.title.trim() || undefined, tiktokHandle: setup.tiktokHandle.trim() || undefined, itemIds: setup.itemIds } });
      setReport(null);
      await reload();
    });
  };
  const stop = () =>
    void action.run(async () => {
      if (!session) return;
      await restaurantFetch(`/live-sales/sessions/${session.id}/stop`, { method: "POST" });
      setReport(await restaurantFetch<Report>(`/live-sales/sessions/${session.id}/report`));
      setLast(null);
      await reload();
    });

  const addLine = (p: Product) =>
    setLines((ls) => [...ls, { menuItemId: p.id, quantity: 1, ...(p.variants.length ? { variantId: p.variants[0].id } : {}), ...(p.options.length ? { choices: p.options.map((o) => o.values[0]) } : {}) }]);
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const unit = (l: Line) => {
    const p = byId(l.menuItemId);
    return (p?.variants.find((v) => v.id === l.variantId)?.price ?? p?.price ?? 0) * l.quantity;
  };

  const saveCart = (e: React.FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      const cart = await restaurantFetch<Cart>("/live-sales/carts", {
        method: "POST",
        body: { buyer: buyer.name.trim(), items: lines, ...(buyer.phone.trim() ? { buyerPhone: buyer.phone.trim(), consent: buyer.consent } : {}) },
      });
      setLast(cart);
      setBuyer({ name: "", phone: "", consent: false });
      setLines([]);
      await reload();
    });
  };
  const setStatus = (c: Cart, status: "OPEN" | "CANCELLED") =>
    action.run(async () => {
      await restaurantFetch(`/live-sales/carts/${c.id}`, { method: "PATCH", body: { status } });
      await reload();
    });

  const summary = (c: Cart) =>
    c.items
      .map((l) => {
        const p = byId(l.menuItemId);
        const v = p?.variants.find((x) => x.id === l.variantId)?.name;
        return `${l.quantity} × ${p?.name ?? "?"}${v ? ` (${v})` : ""}`;
      })
      .join(", ");

  return (
    <div className="space-y-4">
      <PageHeader
        icon="reel"
        title="Vente en live"
        description="Pendant votre live TikTok, notez chaque acheteur et ses articles. Lisez-lui son code : il l'écrit au WhatsApp de Zedeka, qui lui demande l'adresse et le livre."
        actions={
          session ? (
            <button onClick={stop} className={buttonGhost}>
              {t("Terminer le live")}
            </button>
          ) : undefined
        }
      />
      <p className="text-sm text-stone-600">{tariff}</p>
      <ErrorNote message={action.error} />

      {report && <LiveReport report={report} summary={summary} />}

      {!session ? (
        <form onSubmit={start} className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
          <h2 className="font-semibold">{t("Lancer un live")}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              {t("Titre")} <span className="text-stone-500">({t("facultatif")})</span>
              <input maxLength={80} value={setup.title} onChange={(e) => setSetup((s) => ({ ...s, title: e.target.value }))} placeholder={t("Ex. Nouveaux sacs du samedi")} className={`${input} mt-1`} />
            </label>
            <label className="text-sm">
              {t("Compte TikTok")} <span className="text-stone-500">({t("facultatif")})</span>
              <input maxLength={40} value={setup.tiktokHandle} onChange={(e) => setSetup((s) => ({ ...s, tiktokHandle: e.target.value }))} placeholder="@ma_boutique" className={`${input} mt-1`} />
            </label>
          </div>
          <fieldset>
            <legend className="text-sm">{t("Articles du jour (aucun coché : toute la carte)")}</legend>
            {products.length === 0 ? (
              <p className="mt-2 text-sm text-stone-500">{t("Aucun article vendable : ajoutez des articles disponibles à votre carte.")}</p>
            ) : (
              <div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {products.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={setup.itemIds.includes(p.id)}
                      onChange={(e) => setSetup((s) => ({ ...s, itemIds: e.target.checked ? [...s.itemIds, p.id] : s.itemIds.filter((x) => x !== p.id) }))}
                    />
                    {p.name} · {fcfa(p.price)}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <button className={button}>
            {t("Lancer le live")}
          </button>
        </form>
      ) : (
        <>
          {last && (
            <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-4">
              <p className="text-sm text-emerald-900">{t("Panier de {buyer} : lisez ce code à l'antenne", { buyer: last.buyer })}</p>
              <p className="my-1 text-4xl font-bold tracking-wider text-emerald-800">{last.code}</p>
              <p className="text-sm">{t("« {buyer}, écris {code} au WhatsApp de Zedeka, {phone}. On te livre ! »", { buyer: last.buyer, code: last.code, phone: wa })}</p>
              {last.invitedAt && <p className="mt-1 text-sm text-emerald-800">{t("Code envoyé sur WhatsApp au {phone}.", { phone: last.buyerPhone ?? "" })}</p>}
            </div>
          )}

          <form onSubmit={saveCart} className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
            <h2 className="font-semibold">{t("Nouvel acheteur")}</h2>
            <div className="flex flex-wrap gap-2">
              {today.map((p) => (
                <button type="button" key={p.id} onClick={() => addLine(p)} className={buttonGhost}>
                  + {p.name}
                </button>
              ))}
            </div>
            {lines.length > 0 && (
              <ul className="space-y-2">
                {lines.map((l, i) => {
                  const p = byId(l.menuItemId);
                  if (!p) return null;
                  return (
                    <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{p.name}</span>
                      {p.variants.length > 0 && (
                        <select value={l.variantId} onChange={(e) => setLine(i, { variantId: e.target.value })} className={`${input} w-auto`}>
                          {p.variants.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} · {fcfa(v.price)}
                            </option>
                          ))}
                        </select>
                      )}
                      {p.options.map((o, k) => (
                        <select key={o.name} aria-label={o.name} value={l.choices?.[k]} onChange={(e) => setLine(i, { choices: (l.choices ?? []).map((c, j) => (j === k ? e.target.value : c)) })} className={`${input} w-auto`}>
                          {o.values.map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      ))}
                      <input type="number" min={1} max={50} value={l.quantity} onChange={(e) => setLine(i, { quantity: Math.max(1, Number(e.target.value) || 1) })} className={`${input} w-20`} aria-label={t("Quantité")} />
                      <span className="tabular-nums">{fcfa(unit(l))}</span>
                      <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="text-red-700 underline">
                        {t("Retirer")}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                {t("Pseudo TikTok de l'acheteur")}
                <input required maxLength={60} value={buyer.name} onChange={(e) => setBuyer((b) => ({ ...b, name: e.target.value }))} placeholder="@pseudo" className={`${input} mt-1`} />
              </label>
              <label className="text-sm">
                {t("Numéro WhatsApp")} <span className="text-stone-500">({t("facultatif")})</span>
                <input type="tel" inputMode="tel" maxLength={20} value={buyer.phone} onChange={(e) => setBuyer((b) => ({ ...b, phone: e.target.value }))} placeholder="90 12 34 56" className={`${input} mt-1`} />
              </label>
            </div>
            {buyer.phone.trim() && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={buyer.consent} onChange={(e) => setBuyer((b) => ({ ...b, consent: e.target.checked }))} className="mt-1" />
                <span>
                  {t("L'acheteur accepte d'être contacté sur WhatsApp pour sa commande.")}
                  {!data.inviteReady && <span className="block text-stone-500">{t("Le message automatique n'est pas encore actif : lisez-lui le code.")}</span>}
                </span>
              </label>
            )}
            <div className="flex items-center gap-3">
              <button className={button} disabled={lines.length === 0}>
                {t("Créer le panier et son code")}
              </button>
              {lines.length > 0 && <span className="text-sm text-stone-600">{t("Total articles : {total}", { total: fcfa(lines.reduce((s, l) => s + unit(l), 0)) })}</span>}
            </div>
          </form>
        </>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">{session ? t("Paniers du live") : t("Paniers des dernières 48 heures")}</h2>
        {data.carts.length === 0 ? (
          <p className="rounded-2xl bg-surface p-6 text-center text-stone-500">{t("Aucun panier pour le moment.")}</p>
        ) : (
          <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-surface">
            {data.carts.map((c) => (
              <li key={c.id} className={`flex flex-wrap items-center gap-3 p-4 ${c.status === "CANCELLED" ? "opacity-60" : ""}`}>
                <span className="w-20 font-mono text-lg font-bold">{c.code}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    @{c.buyer} · {fcfa(c.amount)}
                  </p>
                  <p className="text-sm text-stone-500">
                    {summary(c)}
                    {c.buyerPhone && <> · {c.invitedAt ? t("code envoyé sur WhatsApp") : c.inviteError ? t("envoi WhatsApp refusé") : t("numéro noté")}</>}
                    {c.orderCode && <> · {t("commande {code}", { code: c.orderCode })}</>}
                  </p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS[c.status].tone}`}>{t(STATUS[c.status].label)}</span>
                {c.status === "OPEN" && (
                  <button onClick={() => setStatus(c, "CANCELLED")} className={buttonGhost}>
                    {t("Annuler")}
                  </button>
                )}
                {c.status === "CANCELLED" && (
                  <button onClick={() => setStatus(c, "OPEN")} className={buttonGhost}>
                    {t("Rétablir")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// Rapport de fin de live : ventes commandées, paniers en attente, acheteurs à relancer (sans numéro).
function LiveReport({ report, summary }: { report: Report; summary: (c: Cart) => string }) {
  const t = useT();
  const r = report.totals;
  return (
    <div className="space-y-2 rounded-2xl border border-stone-200 bg-surface p-4">
      <h2 className="font-semibold">{t("Rapport du live")}</h2>
      <p className="text-sm">
        {t("{n} panier(s) · {o} commandé(s) pour {oa} · {w} en attente pour {wa} · {c} annulé(s)", { n: r.carts, o: r.ordered, oa: fcfa(r.orderedAmount), w: r.open, wa: fcfa(r.openAmount), c: r.cancelled })}
      </p>
      {report.toFollowUp.length > 0 && (
        <div>
          <p className="text-sm font-semibold">{t("À relancer (sans numéro, pas encore commandé)")}</p>
          <ul className="text-sm text-stone-600">
            {report.toFollowUp.map((c) => (
              <li key={c.id}>
                {c.code} · @{c.buyer} · {summary(c)} · {fcfa(c.amount)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {report.waitingWithPhone.length > 0 && (
        <div>
          <p className="text-sm font-semibold">{t("Numéro laissé, pas encore commandé")}</p>
          <ul className="text-sm text-stone-600">
            {report.waitingWithPhone.map((c) => (
              <li key={c.id}>
                {c.code} · @{c.buyer} · {c.buyerPhone} · {fcfa(c.amount)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
