"use client";

import { useCallback, useEffect, useState } from "react";
import { button, buttonGhost, ErrorNote, input, Loading, PageHeader } from "@/components/panel/ui";
import { useT } from "@/lib/i18n/client";

// Appel à l'API de l'espace du vendeur (commerce : restaurantFetch, marchand : merchantFetch).
export type LiveFetcher = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

type Product = { id: string; name: string; price: number; category: string; stock: number | null; variants: { id: string; name: string; price: number }[]; options: { name: string; values: string[]; optional?: boolean; multiple?: boolean; max?: number }[] };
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
  source?: "MANUAL" | "AUTO";
  createdAt: string;
};
type Session = {
  id: string;
  title: string | null;
  tiktokHandle: string | null;
  itemIds: string[];
  startedAt: string;
  autoRead: boolean;
  phoneConsent: boolean;
  readerStatus: string | null;
  readerError: string | null;
};
type Comment = { id: string; seq: number; buyer: string; nickname: string | null; text: string; intent: "BUY" | "CANCEL" | "QUESTION" | "OTHER"; phone: string | null; action: string | null; analyzer: string; createdAt: string };
type Prospect = { buyer: string; nickname: string; phone: string | null; buy: number; questions: number; lastText: string; contactedAt?: string | null };
type Terms = { mode: "COMMISSION" | "FIXED"; commissionRate: number; monthlyFee: number | null };
type LiveView = { shop?: string; terms: Terms; whatsapp: string; inviteReady: boolean; readerReady: boolean; aiReady: boolean; session: Session | null; carts: Cart[]; products: Product[]; comments: Comment[] };
type Report = {
  session?: { id: string };
  totals: { carts: number; ordered: number; orderedAmount: number; open: number; openAmount: number; cancelled: number };
  ordered: Cart[];
  waitingWithPhone: Cart[];
  toFollowUp: (Cart & { contactedAt?: string | null })[];
  prospects?: Prospect[];
};

// État du lecteur des commentaires (conteneur Cloudflare).
const READER: Record<string, { label: string; tone: string }> = {
  connecting: { label: "Connexion au live…", tone: "bg-amber-100 text-amber-900" },
  live: { label: "Commentaires lus en direct", tone: "bg-emerald-100 text-emerald-800" },
  offline: { label: "Le compte n'est pas en direct : nouvel essai toutes les 30 secondes", tone: "bg-amber-100 text-amber-900" },
  disconnected: { label: "Connexion coupée : nouvel essai toutes les 30 secondes", tone: "bg-amber-100 text-amber-900" },
  error: { label: "Lecture impossible pour le moment : nouvel essai toutes les 30 secondes", tone: "bg-red-100 text-red-800" },
  ended: { label: "Le live TikTok est terminé", tone: "bg-stone-200 text-stone-700" },
  stopped: { label: "Lecture arrêtée", tone: "bg-stone-200 text-stone-700" },
};
const INTENT: Record<Comment["intent"], string> = { BUY: "Achat", CANCEL: "Annulation", QUESTION: "Question", OTHER: "Numéro" };
const ACTION: Record<string, string> = { CART: "panier créé", ADDED: "ajouté au panier", CANCELLED: "panier annulé", PHONE: "numéro ajouté au panier", TODO: "à noter à la main" };
const SYNC_MS = 5000;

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
// Onglet « Vente en live », commun à l'espace commerce (/restaurant/live) et à l'appli marchand (/marchand/live).
// merchant : articles = stock du marchand avec un prix ; la commande devient un colis du marchand vers l'acheteur.
export function LiveSalePanel({ fetcher, merchant = false, header = true, onAuthError }: { fetcher: LiveFetcher; merchant?: boolean; header?: boolean; onAuthError?: (e: unknown) => boolean }) {
  const [data, setData] = useState<LiveView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await fetcher<LiveView>("/live-sales"));
      setError(null);
    } catch (e) {
      if (!onAuthError?.(e)) setError((e as Error).message);
    }
  }, [fetcher, onAuthError]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const action = {
    error: actionError,
    run: async (fn: () => Promise<unknown>) => {
      try {
        setActionError(null);
        await fn();
        return true;
      } catch (e) {
        if (!onAuthError?.(e)) setActionError((e as Error).message);
        return false;
      }
    },
  };
  const t = useT();
  const [setup, setSetup] = useState({ title: "", tiktokHandle: "", itemIds: [] as string[], autoRead: false, phoneConsent: false });
  const [buyer, setBuyer] = useState({ name: "", phone: "", consent: false });
  const [lines, setLines] = useState<Line[]>([]);
  const [last, setLast] = useState<Cart | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  // Lecture automatique : toutes les 5 secondes, nouveaux commentaires lus et paniers mis à jour.
  const readingId = data?.session?.autoRead ? data.session.id : null;
  useEffect(() => {
    if (!readingId) return;
    let stopped = false;
    const tick = async () => {
      try {
        const r = await fetcher<{ read: number; actions: number; status: string | null }>(`/live-sales/sessions/${readingId}/sync`, { method: "POST" });
        if (!stopped && (r.read > 0 || r.status !== data?.session?.readerStatus)) await reload();
      } catch {
        // Coupure réseau : on réessaie au prochain tour.
      }
    };
    const timer = setInterval(() => void tick(), SYNC_MS);
    void tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingId]);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  const { session, products, terms } = data;
  const byId = (id: string) => products.find((p) => p.id === id);
  const today = session ? products.filter((p) => session.itemIds.length === 0 || session.itemIds.includes(p.id)) : [];
  const wa = prettyPhone(data.whatsapp);
  const tariff =
    terms.mode === "FIXED"
      ? t("Tarif : forfait de {fee} par mois, plus 5 % des ventes commandées via le live.", { fee: terms.monthlyFee !== null ? fcfa(terms.monthlyFee) : t("à confirmer") })
      : t("Tarif : {rate} % des ventes commandées via le live.", { rate: Math.max(terms.commissionRate, 5) });

  const start = (e: React.FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await fetcher("/live-sales/sessions", {
        method: "POST",
        body: {
          title: setup.title.trim() || undefined,
          tiktokHandle: setup.tiktokHandle.trim() || undefined,
          itemIds: setup.itemIds,
          ...(setup.autoRead ? { autoRead: true, phoneConsent: setup.phoneConsent } : {}),
        },
      });
      setReport(null);
      await reload();
    });
  };
  const stop = () =>
    void action.run(async () => {
      if (!session) return;
      await fetcher(`/live-sales/sessions/${session.id}/stop`, { method: "POST" });
      setReport(await fetcher<Report>(`/live-sales/sessions/${session.id}/report`));
      setLast(null);
      await reload();
    });

  const addLine = (p: Product) =>
    setLines((ls) => [...ls, { menuItemId: p.id, quantity: 1, ...(p.variants.length ? { variantId: p.variants[0].id } : {}), ...(p.options.length ? { choices: p.options.map((o) => (o.optional ? "" : o.values[0])) } : {}) }]);
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const unit = (l: Line) => {
    const p = byId(l.menuItemId);
    return (p?.variants.find((v) => v.id === l.variantId)?.price ?? p?.price ?? 0) * l.quantity;
  };

  const saveCart = (e: React.FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      const cart = await fetcher<Cart>("/live-sales/carts", {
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
      await fetcher(`/live-sales/carts/${c.id}`, { method: "PATCH", body: { status } });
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
      {header ? (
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
      ) : (
        <>
          <p className="text-sm text-stone-600">
            {t("Pendant votre live TikTok, notez chaque acheteur et ses articles. Lisez-lui son code : il l'écrit au WhatsApp de Zedeka, qui lui demande sa position. Un livreur Zedeka ramasse le colis chez vous et encaisse à la livraison.")}
          </p>
          {session && (
            <button onClick={stop} className={buttonGhost}>
              {t("Terminer le live")}
            </button>
          )}
        </>
      )}
      <p className="text-sm text-stone-600">{tariff}</p>
      <ErrorNote message={action.error} />

      {report && (
        <LiveReport
          report={report}
          summary={summary}
          shop={data.shop ?? ""}
          whatsapp={prettyPhone(data.whatsapp)}
          onContacted={async (buyer, done) => {
            if (!report.session) return;
            await fetcher(`/live-sales/sessions/${report.session.id}/contacted`, { method: "POST", body: { buyer, done } });
            setReport(await fetcher<Report>(`/live-sales/sessions/${report.session.id}/report`));
          }}
        />
      )}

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
              <p className="mt-2 text-sm text-stone-500">{merchant ? t("Aucun article vendable : ajoutez des articles avec un prix dans votre stock.") : t("Aucun article vendable : ajoutez des articles disponibles à votre carte.")}</p>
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
          {data.readerReady && (
            <div className="space-y-2 rounded-xl bg-stone-50 p-3">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={setup.autoRead} onChange={(e) => setSetup((s) => ({ ...s, autoRead: e.target.checked }))} className="mt-1" />
                <span>
                  {t("Lire les commentaires du live automatiquement")}
                  <span className="block text-stone-500">
                    {data.aiReady ? t("L'IA repère les « je prends » et crée les paniers.") : t("Les « je prends » sur un article reconnu créent les paniers tout seuls.")}{" "}
                    {t("Avec un numéro, le robot WhatsApp de Zedeka lance l'achat. Sans numéro, le panier va dans votre rapport : envoyez le code en message privé TikTok.")} {t("Compte TikTok obligatoire.")}
                  </span>
                </span>
              </label>
              {setup.autoRead && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={setup.phoneConsent} onChange={(e) => setSetup((s) => ({ ...s, phoneConsent: e.target.checked }))} className="mt-1" />
                  <span>
                    {t("J'annonce dans le live : « Laisse ton numéro en commentaire pour acheter directement sur WhatsApp. »")}
                    <span className="block text-stone-500">{t("Sans cette annonce, les numéros écrits en commentaire ne sont ni gardés ni utilisés.")}</span>
                  </span>
                </label>
              )}
            </div>
          )}
          <button className={button} disabled={setup.autoRead && !setup.tiktokHandle.trim()}>
            {t("Lancer le live")}
          </button>
        </form>
      ) : (
        <>
          {session.autoRead && (
            <p className={`rounded-xl px-3 py-2 text-sm ${(READER[session.readerStatus ?? "connecting"] ?? READER.connecting).tone}`}>
              @{session.tiktokHandle} · {t((READER[session.readerStatus ?? "connecting"] ?? READER.connecting).label)}
            </p>
          )}
          {last && (
            <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-4">
              <p className="text-sm text-emerald-900">{t("Panier de {buyer} : lisez ce code à l'antenne", { buyer: last.buyer })}</p>
              <p className="my-1 text-4xl font-bold tracking-wider text-emerald-800">{last.code}</p>
              <p className="text-sm">{t("« {buyer}, écris {code} au WhatsApp de Zedeka, {phone}. On te livre ! »", { buyer: last.buyer, code: last.code, phone: wa })}</p>
              {last.invitedAt && <p className="mt-1 text-sm text-emerald-800">{t("Code envoyé sur WhatsApp au {phone}.", { phone: last.buyerPhone ?? "" })}</p>}
            </div>
          )}

          {session.autoRead && <CommentFeed comments={data.comments} onNote={(name) => setBuyer({ name, phone: "", consent: false })} />}

          <form id="live-cart-form" onSubmit={saveCart} className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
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
                          {/* Question facultative : « — » pour ne rien choisir. */}
                          {o.optional && <option value="">—</option>}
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
                {c.source === "AUTO" && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs text-sky-800">{t("lu dans le live")}</span>}
                <div className="min-w-0 flex-1 basis-40">
                  <p className="font-semibold">
                    @{c.buyer} · <span className="whitespace-nowrap">{fcfa(c.amount)}</span>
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

// Rapport de fin de live : ventes commandées, paniers en attente, et acheteurs à contacter en message privé TikTok
// (décision de Rachade, 12 déc. 2026) : paniers sans numéro (on envoie le code) et intéressés sans panier.
function LiveReport({
  report,
  summary,
  shop,
  whatsapp,
  onContacted,
}: {
  report: Report;
  summary: (c: Cart) => string;
  shop: string;
  whatsapp: string;
  onContacted: (buyer: string, done: boolean) => Promise<void>;
}) {
  const t = useT();
  const r = report.totals;
  const [busy, setBusy] = useState<string | null>(null);
  const dm = (code: string) =>
    t("Bonjour ! Merci pour ton achat pendant le live de {shop}. Ton code : {code}. Écris ce code au WhatsApp de Zedeka, {whatsapp}, puis envoie ta position : on te livre.", { shop, code, whatsapp });
  const contact = async (buyer: string, done: boolean) => {
    setBusy(buyer);
    try {
      await onContacted(buyer, done);
    } finally {
      setBusy(null);
    }
  };
  const actions = (buyer: string, contacted: boolean, code?: string) => (
    <span className="flex flex-wrap gap-2">
      {code && (
        <button type="button" className={buttonGhost} onClick={() => navigator.clipboard?.writeText(dm(code))}>
          {t("Copier le message")}
        </button>
      )}
      <a className={buttonGhost} href={`https://www.tiktok.com/@${encodeURIComponent(buyer)}`} target="_blank" rel="noreferrer">
        {t("Profil TikTok")}
      </a>
      <button type="button" className={contacted ? buttonGhost : button} disabled={busy === buyer} onClick={() => contact(buyer, !contacted)}>
        {contacted ? t("À recontacter") : t("Contacté")}
      </button>
    </span>
  );
  return (
    <div className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
      <h2 className="font-semibold">{t("Rapport du live")}</h2>
      <p className="text-sm">
        {t("{n} panier(s) · {o} commandé(s) pour {oa} · {w} en attente pour {wa} · {c} annulé(s)", { n: r.carts, o: r.ordered, oa: fcfa(r.orderedAmount), w: r.open, wa: fcfa(r.openAmount), c: r.cancelled })}
      </p>
      {report.toFollowUp.length > 0 && (
        <div>
          <p className="text-sm font-semibold">{t("Sans numéro : envoyez-leur le code en message privé TikTok")}</p>
          <ul className="divide-y divide-stone-100 text-sm">
            {report.toFollowUp.map((c) => (
              <li key={c.id} className={`flex flex-wrap items-center gap-2 py-2 ${c.contactedAt ? "opacity-60" : ""}`}>
                <span className="min-w-0 flex-1 basis-40 text-stone-700">
                  <span className="font-mono font-bold">{c.code}</span> · @{c.buyer} · {summary(c)} · <span className="whitespace-nowrap">{fcfa(c.amount)}</span>
                  {c.contactedAt && <span className="block text-xs text-emerald-700">{t("Contacté")}</span>}
                </span>
                {actions(c.buyer, !!c.contactedAt, c.code)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {report.prospects && report.prospects.length > 0 && (
        <div>
          <p className="text-sm font-semibold">{t("Intéressés sans panier : proposez-leur le produit en message privé TikTok")}</p>
          <ul className="divide-y divide-stone-100 text-sm">
            {report.prospects.map((p) => (
              <li key={p.buyer} className={`flex flex-wrap items-center gap-2 py-2 ${p.contactedAt ? "opacity-60" : ""}`}>
                <span className="min-w-0 flex-1 basis-40 text-stone-700">
                  @{p.buyer}
                  {p.phone && <> · {p.phone}</>} · « {p.lastText} »
                  {p.contactedAt && <span className="block text-xs text-emerald-700">{t("Contacté")}</span>}
                </span>
                {actions(p.buyer, !!p.contactedAt)}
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

// Commentaires utiles lus dans le live, du plus récent au plus ancien. « À noter à la main » : achat dont l'article
// n'a pas été reconnu ; le bouton reprend le pseudo dans le formulaire.
function CommentFeed({ comments, onNote }: { comments: Comment[]; onNote: (buyer: string) => void }) {
  const t = useT();
  return (
    <section className="space-y-2 rounded-2xl border border-stone-200 bg-surface p-4">
      <h2 className="font-semibold">{t("Commentaires lus")}</h2>
      {comments.length === 0 ? (
        <p className="text-sm text-stone-500">{t("Aucun achat ni question pour le moment.")}</p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {comments.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">{t(INTENT[c.intent])}</span>
              <span className="font-semibold">@{c.buyer}</span>
              <span className="min-w-0 flex-1 text-stone-700">{c.text}</span>
              {c.action && c.action !== "TODO" && <span className="text-xs text-emerald-700">{t(ACTION[c.action] ?? c.action)}</span>}
              {c.action === "TODO" && (
                <button
                  type="button"
                  onClick={() => {
                    onNote(c.buyer);
                    document.getElementById("live-cart-form")?.scrollIntoView({ behavior: "smooth" });
                  }}
                  className={buttonGhost}
                >
                  {t("Noter son panier")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
