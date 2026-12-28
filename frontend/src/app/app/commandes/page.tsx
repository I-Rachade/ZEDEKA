"use client";

import { askConfirm } from "@/components/AlertDialog";
import { Icon } from "@/components/panel/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiGet, fcfa, type Restaurant } from "@/lib/api";
import { getCart, reorderLines, saveCart } from "@/lib/cart";
import { customerFetch, km, useSession, type HistoryEntry } from "@/lib/customer";
import { trackHref } from "@/lib/device";
import { useI18n, useT } from "@/lib/i18n/client";
import { MODULE_EMOJI, OPEN_STATUSES, STATUS_COLOR, STATUS_TEXT, type ServiceRequest } from "@/lib/serviceRequests";
import { useHistory } from "../data";
import { card, dateTime, Empty, Logo, Skeleton } from "../ui";
import CodeTrack from "./CodeTrack";
import { useUnreadMessages } from "../messages/unread";

function Entry({ h }: { h: HistoryEntry }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const { t, locale } = useI18n();
  const canReorder = h.kind === "FOOD" && !h.ongoing && h.restaurantSlug && h.items?.length;

  // Remet les plats d'une ancienne commande dans le panier ; les prix seront ceux d'aujourd'hui.
  async function reorder() {
    if (!h.restaurantSlug || !h.items) return;
    setBusy(true);
    try {
      const restaurant = await apiGet<Restaurant>(`/api/restaurants/${h.restaurantSlug}`);
      if (!restaurant) throw new Error(t("Ce restaurant n'est plus sur Zedeka."));
      const { lines, missing } = reorderLines(h.items, restaurant.menuItems);
      if (!lines.length) throw new Error(t("Ces plats ne sont plus proposés."));
      const current = getCart();
      if (current && current.slug !== restaurant.slug && !(await askConfirm(t("Remplacer le panier de {name} ?", { name: current.name }), t("Remplacer")))) return;
      saveCart(restaurant.slug, restaurant.name, lines);
      if (missing.length) window.alert(t("Plus disponible : {items}. Le reste est dans votre panier.", { items: missing.join(", ") }));
      // Tout est encore à la carte : droit à la caisse (récapitulatif direct pour un client connecté).
      router.push(missing.length ? `/r/${restaurant.slug}` : `/r/${restaurant.slug}/commande`);
    } catch (e) {
      window.alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const tile = h.logoUrl ? (
    <Logo url={h.logoUrl} name={h.title} size="h-12 w-12" />
  ) : (
    <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl text-[22px] ${h.kind === "PARCEL" ? "bg-sun/25" : "bg-emerald-600/10"}`} aria-hidden="true">
      {h.kind === "PARCEL" ? "📦" : "🍗"}
    </span>
  );

  // En cours : carte avec la barre nommée, comme le suivi.
  if (h.ongoing) {
    const bar = barFor(h);
    return (
      <li className={`${card} p-4`}>
        <Link href={trackHref(h.code)} className="block">
          <span className="flex gap-3">
            {tile}
            <span className="min-w-0 flex-1">
              <span className="flex items-start justify-between gap-2">
                <span className="truncate text-[17px] font-semibold">{t(h.title)}</span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[12px] font-semibold text-emerald-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                  {t(bar.now)}
                </span>
              </span>
              <span className="block truncate text-[13px] text-stone-500">
                {h.code} · {h.items?.length ? `${t("{n} article(s)", { n: h.items.reduce((n, i) => n + i.quantity, 0) })} · ` : ""}
                {h.distanceKm != null ? `${km(h.distanceKm)} · ` : ""}
                {fcfa(h.total)}
              </span>
            </span>
          </span>
          <span className="mt-3 flex gap-1" aria-hidden="true">
            {bar.labels.map((l, i) => (
              <span key={l} className={`h-1.5 flex-1 rounded-full ${i < bar.reached ? "bg-emerald-600" : i === bar.reached ? "step-now" : "bg-stone-200"}`} />
            ))}
          </span>
          <span className="mt-1 flex gap-1 text-[11px]">
            {bar.labels.map((l, i) => (
              <span key={l} className={`flex-1 truncate text-center ${i === bar.reached ? "font-semibold text-stone-900" : "text-stone-400"}`}>
                {t(l)}
              </span>
            ))}
          </span>
        </Link>
      </li>
    );
  }

  // Passée : ligne compacte avec « Refaire ».
  return (
    <li className="flex items-center gap-3 py-3">
      <Link href={trackHref(h.code)} className="flex min-w-0 flex-1 items-center gap-3">
        {tile}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{t(h.title)}</span>
          <span className="block truncate text-[13px] text-stone-500">
            {h.status === "CANCELLED" ? t("Annulée") : h.kind === "PARCEL" ? t("Livré") : t("Livrée")} · {dateTime(h.createdAt, locale)} · {h.distanceKm != null ? `${km(h.distanceKm)} · ` : ""}
            {fcfa(h.total)}
          </span>
        </span>
      </Link>
      {canReorder ? (
        <button onClick={reorder} disabled={busy} className="shrink-0 rounded-full bg-stone-100 px-3 py-2 text-[13px] font-semibold text-stone-700 disabled:opacity-60">
          {busy ? t("Un instant…") : t("Refaire")}
        </button>
      ) : (
        h.kind === "PARCEL" && (
          <Link href="/colis" className="shrink-0 rounded-full bg-stone-100 px-3 py-2 text-[13px] font-semibold text-stone-700">
            {t("Refaire")}
          </Link>
        )
      )}
    </li>
  );
}

// Barre nommée d'une commande en cours (repas ou colis), comme en haut du suivi.
const FOOD_BAR = { labels: ["Acceptée", "En cuisine", "Prête", "En route", "Livrée"], at: ["CONFIRMED", "PREPARING", "READY", "PICKED_UP", "DELIVERED"] };
const PARCEL_BAR = { labels: ["Reçu", "Livreur", "En route", "Livré"], at: ["PENDING", "CONFIRMED", "PICKED_UP", "DELIVERED"] };
const RANK = ["PENDING", "CONFIRMED", "PREPARING", "READY", "PICKED_UP", "DELIVERED"];
function barFor(h: HistoryEntry) {
  const b = h.kind === "PARCEL" ? PARCEL_BAR : FOOD_BAR;
  const reached = Math.max(0, b.at.findLastIndex((s) => RANK.indexOf(s) <= RANK.indexOf(h.status)));
  const now = h.kind === "PARCEL" && h.status === "PENDING" ? "Livreur cherché" : h.status === "PENDING" ? "Reçue" : b.labels[reached];
  return { labels: b.labels, reached, now };
}

type Ride = {
  id: string;
  code: string;
  status: "SCHEDULED" | "SEARCHING" | "ACCEPTED" | "ONBOARD" | "COMPLETED" | "NO_DRIVER" | "CANCELLED";
  landmark: string | null;
  destination: string | null;
  scheduledFor?: string | null;
  createdAt: string;
  onboardAt: string | null;
  completedAt: string | null;
  cancelledBy: string | null;
  price: number | null;
  rating: number | null;
  ongoing: boolean;
  driver: { name: string; plate: string | null } | null;
};

const RIDE_STATUS: Record<Ride["status"], string> = {
  SCHEDULED: "Réservée",
  SEARCHING: "Recherche d'un Zed",
  ACCEPTED: "Votre Zed arrive",
  ONBOARD: "En route",
  COMPLETED: "Terminée",
  NO_DRIVER: "Aucun Zed disponible",
  CANCELLED: "Annulée",
};

function RideEntry({ r, featured = false }: { r: Ride; featured?: boolean }) {
  const { t, locale } = useI18n();
  const minutes = r.onboardAt && r.completedAt ? Math.max(1, Math.round((new Date(r.completedAt).getTime() - new Date(r.onboardAt).getTime()) / 60_000)) : null;
  const hm = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
  const status = r.status === "CANCELLED" && r.cancelledBy === "CUSTOMER" ? t("Annulée par vous") : t(RIDE_STATUS[r.status]);
  // Carte détaillée (comme la planche) : conducteur, départ et arrivée, durée, prix convenu et note.
  const body = (
    <>
      <span className="flex items-center gap-3">
        <span className="deep-sun grid h-12 w-12 shrink-0 place-items-center rounded-full bg-sun text-[18px] font-bold text-ink-deep" aria-hidden="true">
          {r.driver ? r.driver.name[0]?.toUpperCase() : "🛵"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-bold">
            {t("Course {code}", { code: r.code })} · <span className={r.ongoing ? "text-emerald-700" : r.status === "COMPLETED" ? "" : "text-red-700"}>{status.toLowerCase()}</span>
          </span>
          <span className="block text-[13px] text-stone-500">
            {dateTime(r.createdAt, locale)}
            {r.onboardAt && r.completedAt && ` → ${hm(r.completedAt)}`}
            {minutes !== null && ` · ${t("{n} min", { n: minutes })}`}
          </span>
        </span>
      </span>
      <span className="mt-3 block space-y-2 text-sm">
        <span className="flex gap-3">
          <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full bg-emerald-500 ring-4 ring-emerald-500/15" aria-hidden="true" />
          <span>
            <span className="block text-[12px] text-stone-500">{t("Départ")}</span>
            <span className="block font-semibold">{r.landmark ?? t("Ma position")}</span>
          </span>
        </span>
        {r.destination && (
          <span className="flex gap-3">
            <span className="w-3.5 shrink-0 text-[13px] leading-5" aria-hidden="true">
              🏁
            </span>
            <span>
              <span className="block text-[12px] text-stone-500">{t("Arrivée")}</span>
              <span className="block font-semibold">{r.destination}</span>
            </span>
          </span>
        )}
      </span>
      {r.driver && (
        <span className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2 text-sm">
          <span className="truncate">{r.driver.name}</span>
          {r.driver.plate && <span className="rounded-md bg-ink-deep px-2 py-1 font-mono text-[12px] font-bold text-white">{r.driver.plate}</span>}
        </span>
      )}
      {r.price !== null && (
        <span className="mt-3 flex justify-between text-sm">
          <span>{t("Prix convenu")}</span>
          <span className="font-bold tabular-nums">{fcfa(r.price)}</span>
        </span>
      )}
      {r.status === "COMPLETED" && (
        <span className="mt-2 flex items-center gap-2 text-sm">
          {t("Votre note :")}
          {r.rating !== null ? (
            <span className="text-[17px] text-sun" aria-label={t("{n} sur 5", { n: r.rating })}>
              {"★".repeat(r.rating)}
              <span className="text-stone-300">{"★".repeat(5 - r.rating)}</span>
            </span>
          ) : (
            <span className="font-semibold text-emerald-700">{t("Noter la course")}</span>
          )}
        </span>
      )}
    </>
  );
  // Passée et déjà notée : ligne compacte « Départ → Arrivée » avec « Refaire ».
  if (!featured && !r.ongoing && !(r.status === "COMPLETED" && r.rating === null))
    return (
      <li className="flex items-center gap-3 py-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-sun/25 text-[22px]" aria-hidden="true">
          🛵
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">
            {r.landmark ?? t("Course libre")}
            {r.destination && ` → ${r.destination}`}
          </span>
          <span className="block truncate text-[13px] text-stone-500">
            {[
              dateTime(r.scheduledFor ?? r.createdAt, locale),
              r.status === "SCHEDULED" ? t("réservée") : r.status === "CANCELLED" ? (r.cancelledBy === "CUSTOMER" ? t("annulée par vous") : t("annulée")) : r.status === "NO_DRIVER" ? t("aucun Zed") : null,
              r.price !== null ? fcfa(r.price) : null,
              r.rating !== null ? `★ ${r.rating}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <Link href="/app/zed" className="shrink-0 rounded-full bg-stone-100 px-3 py-2 text-[13px] font-semibold text-stone-700">
          {t("Refaire")}
        </Link>
      </li>
    );
  return (
    <li className={`${card} mb-2 p-4`}>
      {r.ongoing || (r.status === "COMPLETED" && r.rating === null) ? (
        <Link href="/app/zed" className="block">
          {body}
        </Link>
      ) : (
        body
      )}
    </li>
  );
}

// Courses Zed du client : seulement avec un compte (l'appel d'un Zed en demande un).
function useRides(enabled: boolean) {
  const [rides, setRides] = useState<Ride[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!enabled) return;
    setError(null);
    customerFetch<Ride[]>("/zed/rides")
      .then(setRides)
      .catch((e) => setError((e as Error).message));
  }, [enabled]);
  useEffect(load, [load]);
  return { rides, error, reload: load };
}

// Demandes de service du client (courses, gaz, lessive, ménage, dépannage).
function useServiceRequests(enabled: boolean) {
  const [list, setList] = useState<ServiceRequest[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    customerFetch<ServiceRequest[]>("/service-requests")
      .then(setList)
      .catch(() => setList([]));
  }, [enabled]);
  return list;
}

function ServiceEntry({ r }: { r: ServiceRequest }) {
  const { t, locale } = useI18n();
  return (
    <li>
      <Link href={`/app/services/demande/${r.id}`} className={`${card} flex items-center gap-3 p-4`}>
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-emerald-600/10 text-[22px]" aria-hidden="true">
          {MODULE_EMOJI[r.module]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{r.summary}</span>
          <span className="block truncate text-[13px] text-stone-500">
            {[dateTime(r.createdAt, locale), r.finalPrice !== null ? fcfa(r.finalPrice) : fcfa(r.estimate), r.rating !== null ? `★ ${r.rating}` : null].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${STATUS_COLOR[r.status]}`}>{t(STATUS_TEXT[r.status])}</span>
      </Link>
    </li>
  );
}

const ALL_PANES = [
  { key: "ALL", label: "Tout" },
  { key: "FOOD", label: "Repas" },
  { key: "PARCEL", label: "Colis" },
  { key: "RIDE", label: "Zed" },
  { key: "SERVICE", label: "Services" },
] as const;
type Pane = (typeof ALL_PANES)[number]["key"];
type When = "now" | "past";

// Une ligne de la liste, quel que soit le métier : on trie tout par date.
type Row = { key: string; kind: Exclude<Pane, "ALL">; at: string; ongoing: boolean; node: React.ReactNode };

// Accès à « Messages » (conversations avec les livreurs) avec le nombre de messages non lus.
function MessagesButton({ enabled }: { enabled: boolean }) {
  const tr = useT();
  const unread = useUnreadMessages(enabled);
  return (
    <Link href="/app/messages" className="relative inline-flex items-center gap-1.5 rounded-full bg-emerald-600/10 px-3 py-2 text-[14px] font-semibold text-emerald-700 active:scale-95">
      <Icon name="chat" className="h-5 w-5" />
      {tr("Messages")}
      {unread > 0 && (
        <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white" aria-label={tr("{n} message(s) non lu(s)", { n: unread })}>
          {unread}
        </span>
      )}
    </Link>
  );
}

// Mes commandes (écran validé le 25/12) : deux onglets « En cours » et « Passées », puis des puces Tout, Repas, Colis,
// Zed (et Services s'il y a des demandes). Suivre avec un code devient un petit lien en bas.
export default function Orders() {
  const history = useHistory();
  const session = useSession();
  const tr = useT();
  const rides = useRides(Boolean(session));
  const requests = useServiceRequests(Boolean(session));
  const PANES = ALL_PANES.filter((p) => p.key !== "SERVICE" || (requests?.length ?? 0) > 0);
  const [pane, setPane] = useState<Pane>("ALL");
  const [when, setWhen] = useState<When | null>(null);

  const all = history.data ?? [];
  const rows: Row[] = [
    ...all.filter((h) => h.kind === "FOOD" || h.kind === "PARCEL").map((h) => ({ key: h.code, kind: h.kind as "FOOD" | "PARCEL", at: h.createdAt, ongoing: h.ongoing, node: <Entry key={h.code} h={h} /> })),
    ...(rides.rides ?? []).map((r) => ({ key: r.id, kind: "RIDE" as const, at: r.createdAt, ongoing: r.ongoing, node: <RideEntry key={r.id} r={r} featured={r.status === "COMPLETED" && r.rating === null} /> })),
    ...(requests ?? []).map((r) => ({ key: r.id, kind: "SERVICE" as const, at: r.createdAt, ongoing: OPEN_STATUSES.includes(r.status), node: <ServiceEntry key={r.id} r={r} /> })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const ongoingCount = rows.filter((r) => r.ongoing).length;
  // Onglet d'ouverture : « En cours » s'il y a quelque chose en cours, sinon « Passées ».
  const tab: When = when ?? (ongoingCount > 0 ? "now" : "past");
  const shown = rows.filter((r) => (tab === "now") === r.ongoing && (pane === "ALL" || r.kind === pane));
  const loading = history.loading || !history.data || (session && (rides.rides === null || requests === null) && !rides.error);

  const cta = pane === "PARCEL" ? { href: "/colis", label: "Envoyer un colis" } : pane === "RIDE" ? { href: "/app/zed", label: "Appeler un Zed" } : { href: "/app", label: "Commander un repas" };

  return (
    <div className="pb-6">
      <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-[calc(1rem+env(safe-area-inset-top))]">
        <h1 className="text-[28px] font-bold">{tr("Mes commandes")}</h1>
        <MessagesButton enabled={Boolean(session)} />
      </div>
      <div className="sticky top-0 z-20 space-y-3 bg-stone-50 px-4 pb-2 pt-2">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-200/70 p-1">
          {(["now", "past"] as const).map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={tab === w}
              onClick={() => setWhen(w)}
              className={`flex h-10 items-center justify-center gap-1.5 rounded-xl text-[15px] font-semibold transition ${tab === w ? "bg-surface text-ink shadow-sm" : "text-stone-500"}`}
            >
              {tr(w === "now" ? "En cours" : "Passées")}
              {w === "now" && ongoingCount > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-emerald-600 px-1 text-[11px] font-bold text-white">{ongoingCount}</span>}
            </button>
          ))}
        </div>
        <div>
          <p className="px-1 pb-2 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{tr("Toutes mes commandes")}</p>
          <div role="tablist" className="flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-noswipe>
            {PANES.map((p) => (
              <button
                key={p.key}
                role="tab"
                aria-selected={pane === p.key}
                onClick={() => setPane(p.key)}
                className={`flex h-9 shrink-0 items-center rounded-full border px-4 text-[14px] font-semibold transition active:scale-[0.97] ${pane === p.key ? "border-ink-deep bg-ink-deep text-white" : "border-stone-200 bg-surface text-ink"}`}
              >
                {tr(p.label)}
              </button>
            ))}
          </div>
        </div>
      </div>
      {!history.account && (
        <p className="mx-4 mt-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          {tr("Vous voyez les commandes passées depuis ce téléphone.")}{" "}
          <Link href="/app/connexion?suite=/app/commandes" className="font-semibold underline">
            {tr("Connectez-vous")}
          </Link>{" "}
          {tr("pour les retrouver partout et commander à nouveau en un geste.")}
        </p>
      )}
      <section role="tabpanel" aria-label={tr(PANES.find((p) => p.key === pane)?.label ?? "Tout")} className="px-4 py-3">
        {history.error ? (
          <Empty icon="orders" title="Chargement impossible">
            {history.error}{" "}
            <button onClick={history.reload} className="text-emerald-700 underline">
              {tr("Réessayer")}
            </button>
          </Empty>
        ) : loading ? (
          <Skeleton />
        ) : pane === "RIDE" && !session ? (
          <Empty icon="rider" title="Connectez-vous pour voir vos courses libres">
            <Link href="/app/connexion?suite=/app/commandes" className="text-emerald-700 underline">
              {tr("Se connecter")}
            </Link>
          </Empty>
        ) : shown.length === 0 ? (
          <Empty icon={pane === "RIDE" ? "rider" : "orders"} title={tab === "now" ? "Aucune commande en cours" : "Pas encore de commande passée"}>
            <span className="block">{tr("Vos repas, colis et courses Zed apparaîtront ici.")}</span>
            <Link href={cta.href} className="mt-3 inline-flex h-11 items-center rounded-full bg-emerald-700 px-5 text-[15px] font-semibold text-white active:scale-[0.97]">
              {tr(cta.label)}
            </Link>
          </Empty>
        ) : tab === "now" ? (
          <ul className="space-y-3">{shown.map((r) => r.node)}</ul>
        ) : (
          <ul className="divide-y divide-stone-200/70">{shown.map((r) => r.node)}</ul>
        )}
      </section>
      <div className="text-center">
        <CodeTrack />
      </div>
    </div>
  );
}
