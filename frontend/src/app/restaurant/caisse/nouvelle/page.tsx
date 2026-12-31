"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { OpenSwitch, type OpenState } from "@/components/panel/partner";
import { restaurantClient } from "@/lib/partnerClients";
import { isPosMode } from "../mode";
import {
  button,
  buttonGhost,
  ErrorNote,
  input,
  Loading,
} from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { thumbOf } from "@/lib/media";
import {
  apiGet,
  fcfa,
  soldOut,
  type MenuItem,
  type Restaurant,
} from "@/lib/api";
import {
  restaurantFetch,
  type Me,
  type RestaurantOrder,
} from "@/lib/restaurant";
import { lineKey } from "@/lib/cart";
import { useT } from "@/lib/i18n/client";
import { useSubmitKey } from "@/lib/submitKey";
import ItemDialog from "@/app/r/[slug]/ItemDialog";
import {
  describe,
  unitPrice,
  type CartLine,
} from "@/app/r/[slug]/useRestaurantCart";
import { useRestaurant, useRestaurantAction } from "../../useRestaurant";

type Mode = "SUR_PLACE" | "A_EMPORTER";

// Plat qui demande un choix (taille, accompagnement obligatoire, sauce) : la fiche s'ouvre ; sinon, un toucher l'ajoute.
const needsChoice = (m: MenuItem) =>
  m.variants.length > 0 ||
  (m.options ?? []).length > 0 ||
  (m.requiredGroups ?? []).length > 0 ||
  (m.choiceLimits ?? []).some((l) => l.min > 0) ||
  !!m.unitName;

// Caisse comptoir : la caissière saisit la commande d'un client présent (sur place, à une table, ou à emporter), et
// l'encaisse tout de suite ou plus tard. La commande part directement en cuisine, déjà acceptée.
export default function CounterOrderPage() {
  const me = useRestaurant<Me & OpenState>("/me");
  const router = useRouter();
  const action = useRestaurantAction();
  const t = useT();
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<MenuItem | null>(null);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [mode, setMode] = useState<Mode>("SUR_PLACE");
  const [table, setTable] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [paid, setPaid] = useState(true);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<RestaurantOrder | null>(null);
  // Téléphone : le ticket s'ouvre par-dessus la carte (sur grand écran il reste à droite).
  const [ticketOpen, setTicketOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  // Petit message « +1 … » après chaque ajout, pour voir que le toucher a marché.
  const [flash, setFlash] = useState<{ text: string; at: number } | null>(null);
  // Anti-doublon : un second appui (ou un nouvel essai après une réponse perdue) renvoie la même vente.
  const submitKey = useSubmitKey();
  // Plein écran : heure en haut, et « Quitter » ramène au mode caisse si la tablette y était.
  const [now, setNow] = useState(() => Date.now());
  const [back, setBack] = useState("/restaurant");
  useEffect(() => {
    setBack(isPosMode() ? "/restaurant/caisse" : "/restaurant");
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const slug = me.data?.slug;
  // Boutique : vente d'articles en main, sans cuisine ni table ; la vente est prête à remettre.
  const shop = me.data?.kind === "SHOP";
  useEffect(() => {
    if (!slug) return;
    apiGet<Restaurant>(
      `/api/restaurants/${encodeURIComponent(slug)}?surPlace=1`,
    )
      .then((r) =>
        r ? setRestaurant(r) : setLoadError(t("Carte introuvable")),
      )
      .catch((e: Error) => setLoadError(e.message));
  }, [slug, t]);

  const items = useMemo(
    () => (restaurant?.menuItems ?? []).filter((m) => !soldOut(m)),
    [restaurant],
  );
  const categories = useMemo(
    () => [...new Set(items.map((m) => m.category))],
    [items],
  );
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1500);
    return () => clearTimeout(timer);
  }, [flash]);
  // Ticket vidé (dernier article retiré) : on referme la feuille du ticket.
  useEffect(() => {
    if (lines.length === 0) {
      setTicketOpen(false);
      setConfirmClear(false);
    }
  }, [lines.length]);
  const q = search.trim().toLowerCase();
  const shown = items.filter((m) =>
    q ? m.name.toLowerCase().includes(q) : !category || m.category === category,
  );

  if (me.error || loadError)
    return <ErrorNote message={me.error ?? loadError} />;
  if (!restaurant) return <Loading />;

  const add = (
    item: MenuItem,
    variantId: string | undefined,
    addonIds: string[],
    quantity = 1,
    choices: string[] = [],
    lineNote?: string,
    units?: number,
  ) => {
    const key = lineKey(item.id, variantId, addonIds, choices, lineNote, units);
    setLines((ls) =>
      ls.some((l) => l.key === key)
        ? ls.map((l) =>
            l.key === key ? { ...l, quantity: l.quantity + quantity } : l,
          )
        : [
            ...ls,
            {
              key,
              item,
              variantId,
              addonIds,
              ...(choices.length ? { choices } : {}),
              ...(lineNote ? { note: lineNote } : {}),
              ...(units ? { units } : {}),
              quantity,
            },
          ],
    );
    setFlash({ text: `+${quantity} ${item.name}`, at: Date.now() });
    try {
      navigator.vibrate?.(15);
    } catch {
      // vibration non disponible : sans importance
    }
  };
  // Quantité déjà au ticket pour chaque plat (toutes variantes confondues), affichée sur sa tuile.
  const qtyOf = new Map<string, number>();
  for (const l of lines) qtyOf.set(l.item.id, (qtyOf.get(l.item.id) ?? 0) + l.quantity);
  // « − » sur la tuile : retire un exemplaire de la dernière ligne ajoutée pour ce plat.
  const removeOne = (item: MenuItem) => {
    const last = [...lines].reverse().find((l) => l.item.id === item.id);
    if (last) change(last.key, -1);
  };
  const change = (key: string, delta: number) =>
    setLines((ls) =>
      ls
        .map((l) =>
          l.key === key ? { ...l, quantity: l.quantity + delta } : l,
        )
        .filter((l) => l.quantity > 0),
    );
  const total = lines.reduce(
    (s, l) => s + unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity,
    0,
  );
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const sale: Mode = shop ? "A_EMPORTER" : mode;
  const tableNumber =
    sale === "SUR_PLACE" && /^\d{1,3}$/.test(table.trim()) && Number(table) > 0
      ? Number(table)
      : undefined;

  const send = () =>
    action.run(async () => {
      setSending(true);
      try {
        const body = {
          mode: sale,
          tableNumber,
          customerName: name.trim(),
          note: note.trim() || undefined,
          paid,
          items: lines.map((l) => ({
            menuItemId: l.item.id,
            quantity: l.quantity,
            variantId: l.variantId,
            addonIds: l.addonIds,
            choices: l.choices,
            note: l.note,
            units: l.units,
          })),
        };
        const order = await restaurantFetch<RestaurantOrder>(
          "/counter-orders",
          {
            method: "POST",
            body: { ...body, clientKey: submitKey.keyFor(body) },
          },
        );
        submitKey.reset();
        setDone(order);
        setTicketOpen(false);
        setLines([]);
        setTable("");
        setName("");
        setNote("");
        setPaid(true);
      } finally {
        setSending(false);
      }
    });

  const pill = (on: boolean) =>
    `whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold ${on ? "bg-emerald-600 text-white" : "bg-stone-100 text-stone-700"}`;
  const countIn = (c: string | null) => (c ? items.filter((m) => m.category === c).length : items.length);

  // Barre du haut du plein écran, comme le mode caisse et la cuisine (écran B validé le 30/12).
  const header = (
    <header className="flex items-center justify-between gap-2 border-b border-stone-200 bg-surface px-3 py-3 sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-600 text-lg font-extrabold text-white">Z</span>
        <div className="min-w-0 leading-tight">
          <p className="truncate font-bold">{me.data?.name ?? t("Restaurant")}</p>
          <p className="text-xs text-stone-500">{shop ? t("Vente comptoir") : t("Vente au comptoir")}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <p className="hidden text-[19px] font-bold tabular-nums lg:block" aria-label={t("Heure")}>
          {new Date(now).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
        </p>
        {!shop && (
          <Link href="/restaurant/caisse?vue=tableau" className="flex h-10 items-center gap-1.5 rounded-full border border-stone-300 bg-surface px-3 text-sm font-semibold">
            <Icon name="fire" className="h-4 w-4" />
            <span className="hidden sm:inline">{t("Cuisine")}</span>
          </Link>
        )}
        {me.data && <OpenSwitch api={restaurantClient} state={me.data} onChange={me.reload} />}
        <button
          onClick={() => router.push(back)}
          className="flex h-10 items-center gap-1.5 rounded-full bg-stone-100 px-3 text-sm font-semibold text-stone-800"
        >
          <Icon name="close" className="h-4 w-4" />
          <span className="hidden sm:inline">{t("Quitter")}</span>
        </button>
      </div>
    </header>
  );

  if (done)
    return (
      <div className="flex h-dvh flex-col bg-stone-50">
        {header}
        <div className="grid flex-1 place-items-center p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-surface p-6 text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-700">
              <Icon name="check" className="h-7 w-7" />
            </span>
            <p className="text-xl font-semibold">
              {shop ? t("Vente enregistrée") : t("Commande envoyée en cuisine")}
            </p>
            <p className="text-stone-700">
              {done.customerName} · {fcfa(done.total)} ·{" "}
              {done.paymentStatus === "PAID" ? t("Encaissée") : t("À encaisser")}
            </p>
            <p className="font-mono text-sm text-stone-500">{done.code}</p>
            <div className="flex justify-center gap-2">
              <button onClick={() => setDone(null)} className={button}>
                <Icon name="plus" className="h-4 w-4" />{" "}
                {shop ? t("Nouvelle vente") : t("Nouvelle commande")}
              </button>
              <Link href={shop ? "/restaurant/commandes" : "/restaurant/caisse"} className={buttonGhost}>
                {shop ? t("Voir les commandes") : t("Retour à la caisse")}
              </Link>
            </div>
          </div>
        </div>
      </div>
    );

  return (
    <div className="flex h-dvh flex-col bg-stone-50">
      {header}
      <div className="flex min-h-0 flex-1">
        {/* Grand écran : toutes les rubriques dans une colonne à gauche, avec leur nombre d'articles. */}
        {!q && (
          <nav aria-label={t("Rubriques")} className="hidden w-44 shrink-0 space-y-1 overflow-y-auto border-r border-stone-200 bg-surface p-2 lg:block">
            {[null, ...categories].map((c) => (
              <button
                key={c ?? "*"}
                onClick={() => setCategory(c)}
                aria-pressed={category === c}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-3 text-left font-semibold ${category === c ? "bg-emerald-600 text-white" : "text-stone-700 hover:bg-stone-100"}`}
              >
                <span className="min-w-0 truncate">{c ?? t("Tout")}</span>
                <span className={`text-xs ${category === c ? "text-white/80" : "text-stone-400"}`}>{countIn(c)}</span>
              </button>
            ))}
          </nav>
        )}
        <section className={`min-w-0 flex-1 space-y-3 overflow-y-auto p-3 ${count ? "pb-24 lg:pb-3" : ""}`}>
          <ErrorNote message={action.error} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={shop ? t("Chercher un article") : t("Chercher un plat")}
            className={input}
          />
          {!q && (
            <div className="flex gap-2 overflow-x-auto pb-1 lg:hidden">
              <button onClick={() => setCategory(null)} className={pill(!category)}>
                {t("Tout")}
              </button>
              {categories.map((c) => (
                <button key={c} onClick={() => setCategory(c)} className={pill(category === c)}>
                  {c}
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {shown.map((m) => {
              const n = qtyOf.get(m.id) ?? 0;
              return (
                <div key={m.id} data-testid="counter-tile" className="relative">
                  <button
                    onClick={() => (needsChoice(m) || m.addons.length ? setOpen(m) : add(m, undefined, []))}
                    className={`flex h-full w-full flex-col overflow-hidden rounded-xl bg-surface text-left active:scale-[0.98] ${n ? "border-[3px] border-emerald-600" : "border border-stone-200"}`}
                  >
                    {m.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant
                      <img src={thumbOf(m.imageUrl)} alt="" loading="lazy" decoding="async" className="aspect-[16/10] w-full object-cover" />
                    ) : (
                      <span className="grid aspect-[16/10] w-full place-items-center bg-stone-100 text-stone-400">
                        <Icon name="bag" className="h-8 w-8" />
                      </span>
                    )}
                    <span className="line-clamp-2 px-3 pt-2 font-semibold">{m.name}</span>
                    <span className="px-3 pb-3 text-sm text-stone-600">
                      {fcfa(m.variants.length ? Math.min(...m.variants.map((v) => v.price)) : m.price)}
                    </span>
                  </button>
                  {/* Déjà au ticket : la quantité se voit sur le plat, et « − » corrige sans ouvrir le ticket. */}
                  {n > 0 && (
                    <>
                      <span className="pointer-events-none absolute right-2 top-2 grid h-9 min-w-9 place-items-center rounded-full bg-emerald-600 px-2 text-lg font-bold text-white shadow-md">
                        {n}
                      </span>
                      <button
                        onClick={() => removeOne(m)}
                        className="absolute left-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-surface text-xl font-bold shadow-md"
                        aria-label={t("Retirer un")}
                      >
                        −
                      </button>
                    </>
                  )}
                </div>
              );
            })}
            {shown.length === 0 && (
              <p className="col-span-full p-4 text-center text-stone-500">{shop ? t("Aucun article") : t("Aucun plat")}</p>
            )}
          </div>
        </section>

        {/* Téléphone : fond sombre derrière le ticket ouvert ; un toucher le referme. */}
        {ticketOpen && (
          <button aria-label={t("Fermer")} onClick={() => setTicketOpen(false)} className="fixed inset-0 z-40 bg-stone-900/45 lg:hidden" />
        )}
        {/* Ticket : colonne à droite sur toute la hauteur (grand écran), feuille du bas (téléphone). */}
        <aside
          className={`flex-col bg-surface lg:static lg:z-auto lg:flex lg:max-h-none lg:w-[380px] lg:shrink-0 lg:rounded-none lg:border-l lg:border-t-0 lg:border-stone-200 lg:shadow-none ${
            ticketOpen ? "fixed inset-x-0 bottom-0 z-50 flex max-h-[88vh] rounded-t-2xl border-t border-stone-200 shadow-2xl" : "hidden"
          }`}
        >
          <div className="space-y-2 px-4 pt-3">
            <span className="mx-auto block h-1.5 w-11 rounded-full bg-stone-300 lg:hidden" />
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold">{t("Ticket · {n} article(s)", { n: count })}</h2>
              <div className="flex items-center gap-2">
                {lines.length > 0 && (
                  <button
                    onClick={() => setConfirmClear(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-red-200 px-3 py-1 text-sm font-semibold text-red-700"
                  >
                    <Icon name="trash" className="h-4 w-4" /> {t("Vider")}
                  </button>
                )}
                <button onClick={() => setTicketOpen(false)} className="grid h-8 w-8 place-items-center rounded-full bg-stone-100 lg:hidden" aria-label={t("Fermer")}>
                  <Icon name="close" className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4">
            {lines.length === 0 ? (
              <p className="py-2 text-sm text-stone-500">
                {shop ? t("Touchez un article pour l'ajouter.") : t("Touchez un plat pour l'ajouter.")}
              </p>
            ) : (
              <ul className="divide-y divide-stone-100 text-sm">
                {lines.map((l) => (
                  <li key={l.key} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1">{describe(l)}</span>
                    <button onClick={() => change(l.key, -1)} className="grid h-8 w-8 place-items-center rounded-full bg-stone-100" aria-label={t("Retirer un")}>
                      −
                    </button>
                    <span className="w-5 text-center font-semibold">{l.quantity}</span>
                    <button onClick={() => change(l.key, 1)} className="grid h-8 w-8 place-items-center rounded-full bg-stone-100" aria-label={t("Ajouter un")}>
                      +
                    </button>
                    <span className="w-20 text-right">{fcfa(unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="space-y-3 border-t border-stone-200 bg-stone-50 px-4 pb-4 pt-3">
            <div className="flex justify-between text-xl font-bold">
              <span>{t("Total")}</span>
              <span>{fcfa(total)}</span>
            </div>
            {!shop && (
              <div className="flex gap-2">
                <button onClick={() => setMode("SUR_PLACE")} aria-pressed={mode === "SUR_PLACE"} className={`flex-1 ${pill(mode === "SUR_PLACE")}`}>
                  {t("Sur place")}
                </button>
                <button onClick={() => setMode("A_EMPORTER")} aria-pressed={mode === "A_EMPORTER"} className={`flex-1 ${pill(mode === "A_EMPORTER")}`}>
                  {t("À emporter")}
                </button>
              </div>
            )}
            {/* Un seul champ : un numéro devient la table, un mot le prénom du client (écran validé le 25/12). */}
            <label className="block text-sm">
              {!shop && mode === "SUR_PLACE" ? t("Table ou prénom") : t("Prénom du client")}{" "}
              <span className="text-stone-500">({t("facultatif")})</span>
              <input
                value={!shop && mode === "SUR_PLACE" && table ? table : name}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!shop && mode === "SUR_PLACE" && /^\d{1,3}$/.test(v.trim())) {
                    setTable(v.trim());
                    setName("");
                  } else {
                    setTable("");
                    setName(v);
                  }
                }}
                maxLength={80}
                className={`${input} mt-1`}
              />
            </label>
            <label className="block text-sm">
              {shop ? t("Remarque") : t("Remarque pour la cuisine")} <span className="text-stone-500">({t("facultatif")})</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={`${input} mt-1`} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="h-5 w-5" />
              {shop
                ? t("Encaissé maintenant (espèces ou mobile money en boutique)")
                : t("Encaissé maintenant (espèces ou mobile money au restaurant)")}
            </label>
            <button onClick={send} disabled={sending || lines.length === 0} className={`${button} w-full py-4 text-base`}>
              {sending
                ? t("Envoi…")
                : shop
                  ? t("Valider la vente · {total}", { total: fcfa(total) })
                  : t("Envoyer en cuisine · {total}", { total: fcfa(total) })}
            </button>
          </div>
        </aside>
      </div>
      {flash && (
        <div
          key={flash.at}
          role="status"
          className={`pointer-events-none fixed left-1/2 z-40 max-w-[90vw] -translate-x-1/2 truncate rounded-full bg-stone-900 px-4 py-2 text-sm font-semibold text-white shadow-lg ${count ? "bottom-24 lg:bottom-6" : "bottom-6"}`}
        >
          {flash.text}
        </div>
      )}
      {/* Téléphone : barre fixe en bas, avec le nombre d'articles et le total. */}
      {count > 0 && !ticketOpen && (
        <button
          onClick={() => setTicketOpen(true)}
          className="fixed inset-x-3 bottom-3 z-30 flex items-center justify-between gap-3 rounded-2xl bg-emerald-600 px-4 py-3 text-left text-white shadow-xl lg:hidden"
        >
          <span>
            <span className="block font-bold">{t("Ticket · {n} article(s)", { n: count })}</span>
            <span className="block text-sm opacity-90">{fcfa(total)}</span>
          </span>
          <span className="rounded-xl bg-surface px-3 py-2 text-sm font-bold text-emerald-700">{t("Voir le ticket")}</span>
        </button>
      )}
      {confirmClear && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] grid place-items-center bg-stone-900/45 p-6">
          <div className="w-full max-w-sm space-y-3 rounded-2xl bg-surface p-5 text-center">
            <p className="text-lg font-semibold">{t("Vider le ticket ?")}</p>
            <p className="text-sm text-stone-600">
              {t("{n} article(s), {total}, seront retirés. Rien n'est envoyé.", { n: count, total: fcfa(total) })}
            </p>
            <div className="flex gap-2">
              <button onClick={() => setConfirmClear(false)} className={`${buttonGhost} flex-1 justify-center`}>
                {t("Annuler")}
              </button>
              <button
                onClick={() => {
                  setLines([]);
                  setConfirmClear(false);
                }}
                className="flex-1 rounded-xl bg-red-700 px-4 py-2.5 font-semibold text-white"
              >
                {t("Vider")}
              </button>
            </div>
          </div>
        </div>
      )}
      {open && (
        <ItemDialog item={open} open onAdd={(v, a, qty, c, n, u) => (add(open, v, a, qty, c, n, u), setOpen(null))} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}
