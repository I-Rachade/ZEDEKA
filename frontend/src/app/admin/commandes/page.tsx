"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import DataTable, { type Column } from "@/components/panel/DataTable";
import { Icon } from "@/components/panel/icons";
import { fcfa } from "@/lib/api";
import { adminDownload, adminFetch, formatTime, orderOrigin, orderTitle, type AdminOrder, type AdminOrderStatus } from "@/lib/admin";
import type { T } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, Card, ErrorNote, input, Loading, PageHeader, StatusBadge, Tabs } from "../ui";
import { useAction, useAdmin } from "../useAdmin";
import { useLiveRefresh } from "@/lib/live";

// Taille d'une page de la liste (même valeur que l'API, routes/adminOrders.ts).
const ORDERS_PAGE = 50;

// Cinq onglets au lieu de neuf ; « Sans livreur », le plus urgent, en rouge (écran validé le 25/12).
type Tab = "todo" | "nodriver" | "done" | "CANCELLED" | "ALL";
const TABS: Tab[] = ["todo", "nodriver", "done", "CANCELLED", "ALL"];
const TAB_LABEL: Record<Tab, string> = { todo: "À traiter", nodriver: "Sans livreur", done: "Terminées", CANCELLED: "Annulées", ALL: "Toutes" };
type Counts = Record<AdminOrderStatus | "ALL" | "NO_DRIVER", number>;
const tabCount = (c: Counts | null | undefined, tab: Tab) =>
  !c ? undefined : tab === "todo" ? c.PENDING + c.CONFIRMED + c.PREPARING + c.READY + c.PICKED_UP : tab === "nodriver" ? c.NO_DRIVER : tab === "done" ? c.DELIVERED : tab === "CANCELLED" ? c.CANCELLED : c.ALL;
// Raccourcis de dates à la place des champs jj/mm/aaaa (heure de Lomé = UTC).
const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
const RANGES = [
  { label: "Aujourd'hui", from: () => day(0) },
  { label: "7 jours", from: () => day(6) },
  { label: "30 jours", from: () => day(29) },
] as const;

const columns = (t: T): Column<AdminOrder>[] => [
  {
    header: "Commande",
    mobile: "title",
    cell: (o) => {
      // Saisie au bureau (téléphone, WhatsApp…) ou par le restaurant : canal d'origine sous le code.
      const origin = orderOrigin(o);
      return (
        <>
          <span className="whitespace-nowrap font-semibold">{o.code}</span>
          {origin && <span className="block text-xs text-stone-500">{t(origin)}</span>}
        </>
      );
    },
  },
  { header: "Statut", mobile: "badge", cell: (o) => <StatusBadge status={o.status} /> },
  { header: "Date", cell: (o) => formatTime(o.createdAt) },
  { header: "Partenaire", cell: (o) => orderTitle(o, t) },
  // Le téléphone est dans le détail : le tableau reste lisible.
  { header: "Client", cell: (o) => o.customerName },
  { header: "Zone", mobile: "hide", cell: (o) => o.zone.name.split(" – ")[0] },
  {
    header: "Livreur",
    cell: (o) => (o.driver ? o.driver.name : o.tableNumber != null ? t("Table {number}", { number: o.tableNumber }) : o.fulfillment === "PICKUP" ? t("À emporter") : <span className="text-amber-700">{t("Sans livreur")}</span>),
  },
  {
    header: "Total",
    align: "right",
    cell: (o) => (
      <>
        <span className="whitespace-nowrap font-medium">{fcfa(o.total)}</span>
        <span className={`block text-xs ${o.paymentStatus === "PAID" ? "text-emerald-700" : "text-stone-500"}`}>{o.paymentStatus === "PAID" ? t("payée") : t("non payée")}</span>
      </>
    ),
  },
];

export default function OrdersPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Orders />
    </Suspense>
  );
}

function Orders() {
  const urlQ = useSearchParams().get("q") ?? "";
  const [tab, setTab] = useState<Tab>("ALL");
  const [custom, setCustom] = useState(false);
  const [filters, setFilters] = useState({ q: urlQ, from: "", to: "", type: "", fulfillment: "" });
  const [search, setSearch] = useState(urlQ);
  const t = useT();

  // La recherche de l'en-tête arrive par l'adresse (?q=…).
  useEffect(() => {
    setSearch(urlQ);
    setFilters((f) => ({ ...f, q: urlQ }));
  }, [urlQ]);

  const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
  const listParams = new URLSearchParams(params);
  if (tab === "CANCELLED") listParams.set("status", tab);
  else if (tab !== "ALL") listParams.set("group", tab);

  const orders = useAdmin<AdminOrder[]>(`/orders?${listParams}`);
  // Pages suivantes (50 commandes chacune), ajoutées sous la première ; remises à zéro quand la liste change.
  const listKey = listParams.toString();
  const [more, setMore] = useState<{ key: string; rows: AdminOrder[]; full: boolean }>({ key: "", rows: [], full: true });
  const extra = more.key === listKey ? more : { key: listKey, rows: [], full: true };
  const rows = orders.data ? [...orders.data, ...extra.rows] : null;
  const canLoadMore = !!orders.data && (extra.rows.length ? extra.full : orders.data.length >= ORDERS_PAGE);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setMore({ key: "", rows: [], full: true }), [orders.data]);
  const loadMore = async () => {
    const last = rows?.[rows.length - 1];
    if (!last) return;
    setLoadingMore(true);
    const next = new URLSearchParams(listParams);
    next.set("before", last.createdAt);
    await run(async () => {
      const page = await adminFetch<AdminOrder[]>(`/orders?${next}`);
      setMore({ key: listKey, rows: [...extra.rows, ...page], full: page.length >= ORDERS_PAGE });
    });
    setLoadingMore(false);
  };
  const counts = useAdmin<Counts>(`/orders/counts?${params}`);
  // Statuts et compteurs suivent les livreurs et les restaurants sans recharger la page. Pas pendant qu'on
  // parcourt les pages suivantes : une relecture les remettrait à zéro.
  useLiveRefresh(
    () => {
      void orders.reload();
      void counts.reload();
    },
    { every: 15_000, enabled: extra.rows.length === 0 },
  );
  const { error, run } = useAction();

  const set = (key: keyof typeof filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div>
      <PageHeader
        icon="orders"
        title="Commandes"
        count={counts.data?.ALL}
        description="Repas et colis : statut, paiement et livreur."
        actions={
          <>
            <Link href="/admin/commandes/nouvelle" className={button}>
              <Icon name="plus" className="h-4 w-4" />
              {t("Nouvelle commande")}
            </Link>
            <button onClick={() => run(() => adminDownload(`/orders?${listParams}&format=csv`, "commandes-zedeka.csv"))} className={buttonGhost}>
              <Icon name="download" className="h-4 w-4" />
              {t("Export CSV")}
            </button>
          </>
        }
      />

      <Card title="Liste des commandes" icon="orders" collapsible="admin-commandes">
        <Tabs
          tabs={TABS.map((s) => ({ value: s, label: TAB_LABEL[s], count: tabCount(counts.data, s) }))}
          value={tab}
          onChange={setTab}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFilters((f) => ({ ...f, q: search }));
          }}
          className="grid gap-2 sm:grid-cols-5"
        >
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Code, nom ou téléphone")} className={`${input} sm:col-span-2`} />
          <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2">
            {RANGES.map((r) => {
              const on = !custom && filters.from === r.from() && !filters.to;
              return (
                <button key={r.label} type="button" onClick={() => (setCustom(false), setFilters((f) => ({ ...f, from: on ? "" : r.from(), to: "" })))} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-ink text-white" : "bg-stone-100 text-stone-700"}`}>
                  {t(r.label)}
                </button>
              );
            })}
            <button type="button" onClick={() => setCustom((c) => !c)} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${custom ? "bg-ink text-white" : "bg-stone-100 text-stone-700"}`}>
              {t("Choisir…")}
            </button>
          </div>
          {custom && (
            <>
              <label className="flex min-w-0 items-center gap-2 text-sm text-stone-600">
                <span className="w-6 shrink-0">{t("Du")}</span>
                <input type="date" value={filters.from} onChange={set("from")} className={input} />
              </label>
              <label className="flex min-w-0 items-center gap-2 text-sm text-stone-600">
                <span className="w-6 shrink-0">{t("Au")}</span>
                <input type="date" value={filters.to} onChange={set("to")} className={input} />
              </label>
            </>
          )}
          <button className="rounded-lg bg-night-soft px-3 py-2 text-sm text-white">{t("Rechercher")}</button>
          <select value={filters.type} onChange={set("type")} className={input}>
            <option value="">{t("Repas et colis")}</option>
            <option value="FOOD">{t("Repas")}</option>
            <option value="PARCEL">{t("Colis")}</option>
            <option value="SHOP">{t("Boutiques")}</option>
          </select>
          <select value={filters.fulfillment} onChange={set("fulfillment")} className={input}>
            <option value="">{t("Livraison et à emporter")}</option>
            <option value="DELIVERY">{t("Livraison")}</option>
            <option value="PICKUP">{t("À emporter")}</option>
          </select>
          {(filters.q || filters.from || filters.to || filters.type || filters.fulfillment) && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilters({ q: "", from: "", to: "", type: "", fulfillment: "" });
              }}
              className="text-left text-sm text-stone-500"
            >
              {t("Effacer les filtres")}
            </button>
          )}
        </form>

        <div className="mt-4">
          <ErrorNote message={error ?? orders.error} />
          {!rows ? <Loading /> : <DataTable columns={columns(t)} rows={rows} rowKey={(o) => o.id} rowHref={(o) => `/admin/commandes/${o.id}`} empty="Aucune commande." />}
          {canLoadMore && (
            <button type="button" onClick={loadMore} disabled={loadingMore} className={`${buttonGhost} mt-3 w-full`}>
              {loadingMore ? t("Chargement…") : t("Charger plus")}
            </button>
          )}
        </div>
      </Card>

      <DriverRides />
    </div>
  );
}

type DriverRide = {
  id: string;
  code: string;
  status: string;
  landmark: string | null;
  destination: string | null;
  stops: string | null;
  quotedPrice: number | null;
  price: number | null;
  createdAt: string;
  completedAt: string | null;
  customer: { name: string | null; phone: string };
  driver: { name: string; phone: string } | null;
};

const RIDE_LABEL: Record<string, string> = { ONBOARD: "En cours", ACCEPTED: "En cours", COMPLETED: "Terminée", CANCELLED: "Annulée" };

function stopsOf(r: DriverRide): string[] {
  try {
    const v = r.stops ? JSON.parse(r.stops) : null;
    if (Array.isArray(v) && v.length) return v.filter((x): x is string => typeof x === "string");
  } catch {}
  return r.destination ? [r.destination] : [];
}

// Courses enregistrées par les livreurs eux-mêmes (client pris dans la rue ou qui les appelle), 7 derniers jours.
function DriverRides() {
  const t = useT();
  const rides = useAdmin<DriverRide[]>("/orders/driver-rides");
  useLiveRefresh(() => void rides.reload(), { every: 30_000 });
  return (
    <Card className="mt-4" title="Courses enregistrées par les livreurs" icon="car" collapsible="admin-courses-livreurs">
      <p className="mb-3 text-sm text-stone-500">{t("Clients pris dans la rue ou qui appellent le livreur directement. 7 derniers jours.")}</p>
      <ErrorNote message={rides.error} />
      {!rides.data ? (
        <Loading />
      ) : (
        <DataTable
          rows={rides.data}
          rowKey={(r) => r.id}
          empty="Aucune course enregistrée par un livreur ces 7 derniers jours."
          columns={[
            { header: "Course", mobile: "title", cell: (r) => <span className="font-semibold">{r.code}</span> },
            {
              header: "Statut",
              mobile: "badge",
              cell: (r) => (
                <span className={`rounded-full px-2 py-1 text-xs font-semibold ${r.status === "COMPLETED" ? "bg-emerald-50 text-emerald-700" : r.status === "CANCELLED" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                  {t(RIDE_LABEL[r.status] ?? r.status)}
                </span>
              ),
            },
            { header: "Date", cell: (r) => formatTime(r.createdAt) },
            { header: "Livreur", cell: (r) => r.driver?.name ?? "–" },
            { header: "Client", cell: (r) => `${r.customer.name ?? t("Client")} · ${r.customer.phone}` },
            {
              header: "Itinéraire",
              cell: (r) => {
                const stops = stopsOf(r);
                return (
                  <span className="text-sm">
                    {[r.landmark, ...stops].filter(Boolean).join(" → ")}
                    {stops.length > 1 && <span className="block text-xs text-stone-500">{t("{n} arrêts", { n: stops.length })}</span>}
                  </span>
                );
              },
            },
            { header: "Prix", align: "right", cell: (r) => (r.price ?? r.quotedPrice) != null ? fcfa((r.price ?? r.quotedPrice)!) : "–" },
          ]}
        />
      )}
    </Card>
  );
}
