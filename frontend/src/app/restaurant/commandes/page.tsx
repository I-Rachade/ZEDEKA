"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import DataTable, { type Column } from "@/components/panel/DataTable";
import { Icon } from "@/components/panel/icons";
import {
  StatusPill,
  type OrderStatus,
} from "@/components/panel/status";
import {
  buttonGhost,
  Card,
  ErrorNote,
  input,
  Loading,
  PageHeader,
  Tabs,
} from "@/components/panel/ui";
import { fcfa, lineLabel } from "@/lib/api";
import { formatTime } from "@/lib/admin";
import { hasKitchenScreen, type Me, type RestaurantOrder } from "@/lib/restaurant";
import { useOnNewOrder } from "../useNewOrders";
import { useOnOrdersChanged } from "../pulse";
import OrderBoard from "./OrderBoard";
import { useRestaurant } from "../useRestaurant";
import type { T } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";

// Trois onglets au lieu de neuf : à traiter, terminées, annulées ; « Toutes » sert à la recherche (écran validé le 25/12).
type Tab = "TODO" | "DONE" | "CANCELLED" | "ALL";
const TABS: Tab[] = ["TODO", "DONE", "CANCELLED", "ALL"];
const TAB_LABEL: Record<Tab, string> = { TODO: "À traiter", DONE: "Terminées", CANCELLED: "Annulées", ALL: "Toutes" };
const TAB_STATUSES: Record<Tab, OrderStatus[]> = {
  TODO: ["PENDING", "CONFIRMED", "PREPARING", "READY"],
  DONE: ["PICKED_UP", "DELIVERED"],
  CANCELLED: ["CANCELLED"],
  ALL: [],
};
// Ancien lien ?statut=PREPARING : on ouvre l'onglet qui contient ce statut.
const tabOf = (s: string | null): Tab | null =>
  !s ? null : s === "ALL" ? "ALL" : (TABS.find((t) => TAB_STATUSES[t].includes(s as OrderStatus)) ?? null);

const columns = (t: T): Column<RestaurantOrder>[] => [
  {
    header: "Commande",
    mobile: "title",
    cell: (o) => <span className="font-semibold">{o.code}</span>,
  },
  {
    header: "Statut",
    mobile: "badge",
    cell: (o) => <StatusPill status={o.status} />,
  },
  { header: "Heure", cell: (o) => formatTime(o.createdAt) },
  { header: "Client", cell: (o) => o.customerName },
  {
    header: "Plats",
    cell: (o) => (
      <span className="line-clamp-2 max-w-xs">
        {o.items.map((i) => `${i.quantity}× ${lineLabel(i)}`).join(", ")}
      </span>
    ),
  },
  {
    header: "Mode",
    cell: (o) =>
      o.tableNumber != null ? (
        <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800">
          {t("Table {number}", { number: o.tableNumber })}
        </span>
      ) : o.kioskNumber != null ? (
        <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800" title={o.kioskDeviceName ?? undefined}>
          {t("Borne n° {number}", { number: o.kioskNumber })}
          {o.kioskDeviceName && ` · ${o.kioskDeviceName}`}
        </span>
      ) : o.fulfillment === "PICKUP" ? (
        t("À emporter")
      ) : (
        t("Livraison")
      ),
  },
  {
    header: "Montant",
    align: "right",
    cell: (o) => <span className="font-medium">{fcfa(o.subtotal)}</span>,
  },
];

export default function RestaurantOrdersPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Orders />
    </Suspense>
  );
}

function Orders() {
  const params = useSearchParams();
  const urlQ = params.get("q") ?? "";
  const urlTab = tabOf(params.get("statut"));
  const [tab, setTab] = useState<Tab>(urlTab ?? (urlQ ? "ALL" : "TODO"));
  const [q, setQ] = useState(urlQ);
  // « En direct » (tableau) par défaut ; la liste complète reste dans l'onglet « Historique ».
  const [view, setView] = useState<"LIVE" | "LIST">(
    urlQ || urlTab ? "LIST" : "LIVE",
  );
  const [boardKey, setBoardKey] = useState(0);
  // Sans plan Pro, l'écran « En direct » montre l'offre Pro : la liste devient l'affichage par défaut.
  const me = useRestaurant<Me>("/me");
  const kitchen = hasKitchenScreen(me.data);
  useEffect(() => {
    if (me.data && !hasKitchenScreen(me.data)) setView("LIST");
  }, [me.data]);
  const [search, setSearch] = useState(urlQ);
  const tr = useT();

  useEffect(() => {
    setQ(urlQ);
    setSearch(urlQ);
    if (urlQ) {
      setTab("ALL");
      setView("LIST");
    }
  }, [urlQ]);
  useEffect(() => {
    if (urlTab) {
      setTab(urlTab);
      setView("LIST");
    } else if (!urlQ) setView("LIVE");
  }, [urlTab, urlQ]);

  const filter = new URLSearchParams(q ? { q } : {});
  const listParams = new URLSearchParams(filter);
  if (tab === "TODO") listParams.set("active", "1");
  else if (tab === "DONE") listParams.set("done", "1");
  else if (tab === "CANCELLED") listParams.set("status", "CANCELLED");
  const orders = useRestaurant<RestaurantOrder[]>(`/orders?${listParams}`);
  const counts = useRestaurant<Record<OrderStatus | "ALL", number>>(`/orders/counts?${filter}`);
  const countOf = (t: Tab) =>
    counts.data && (t === "ALL" ? counts.data.ALL : TAB_STATUSES[t].reduce((n, s) => n + (counts.data?.[s] ?? 0), 0));
  const { reload: reloadOrders } = orders;
  const { reload: reloadCounts } = counts;
  const refresh = useCallback(
    () => (reloadOrders(), reloadCounts(), setBoardKey((k) => k + 1)),
    [reloadOrders, reloadCounts],
  );
  useOnNewOrder(refresh);
  // Plus de bouton « Actualiser » : la liste suit les changements toute seule.
  useOnOrdersChanged(refresh);

  return (
    <div>
      <PageHeader
        icon="orders"
        title="Commandes"
        count={counts.data?.ALL}
        description="Acceptez les nouvelles commandes, suivez la préparation et signalez quand elles sont prêtes."
        actions={
          <>
            <button onClick={() => window.print()} className={buttonGhost}>
              <Icon name="print" className="h-4 w-4" />
              {tr("Imprimer la liste")}
            </button>
          </>
        }
      />
      <div className="mb-4 flex items-center justify-between gap-2 print:hidden">
        <div
          role="tablist"
          className="inline-flex rounded-[11px] border border-stone-200 bg-surface p-1"
        >
          {(["LIVE", "LIST"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`rounded-md px-3 py-2 text-sm font-semibold ${view === v ? "bg-[#0e7c4a] text-white" : "text-stone-600 hover:bg-stone-50"}`}
            >
              {tr(v === "LIVE" ? "En direct" : "Historique")}
              {v === "LIVE" && !kitchen && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">Pro</span>}
            </button>
          ))}
        </div>
        {view === "LIVE" && kitchen && (
          <span className="inline-flex items-center gap-2 rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0e7c4a]" />{" "}
            {tr("Alertes actives")}
          </span>
        )}
      </div>
      {view === "LIVE" && !kitchen ? (
        <KitchenUpsell />
      ) : view === "LIVE" ? (
        <OrderBoard reloadKey={boardKey} />
      ) : (
        <Card>
          <Tabs
            tabs={TABS.map((t) => ({
              value: t,
              label: TAB_LABEL[t],
              count: countOf(t) ?? undefined,
            }))}
            value={tab}
            onChange={setTab}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setQ(search.trim());
            }}
            className="flex gap-2 print:hidden"
          >
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr("Code, nom ou téléphone du client")}
              className={`${input} max-w-md`}
            />
            <button className={buttonGhost}>
              <Icon name="search" className="h-4 w-4" />
              {tr("Rechercher")}
            </button>
            {q && (
              <button
                type="button"
                onClick={() => (setQ(""), setSearch(""))}
                className="text-sm text-stone-500"
              >
                {tr("Effacer")}
              </button>
            )}
          </form>
          <div className="mt-4">
            <ErrorNote message={orders.error} />
            {!orders.data ? (
              <Loading />
            ) : (
              <DataTable
                columns={columns(tr)}
                rows={orders.data}
                rowKey={(o) => o.id}
                rowHref={(o) => `/restaurant/commandes/${o.id}`}
                empty="Aucune commande ici."
              />
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

// Écran de cuisine réservé au plan Pro : ce qu'il apporte et comment l'obtenir.
function KitchenUpsell() {
  const tr = useT();
  return (
    <Card>
      <div className="space-y-3 p-2 text-sm text-stone-700">
        <p className="text-base font-bold text-ink">{tr("L'écran de cuisine est inclus dans le plan Pro")}</p>
        <p>{tr("Trois colonnes en direct (nouvelles, en cuisine, prêtes), un chrono par commande et les retards en haut, sur une tablette ou une télé en cuisine.")}</p>
        <p>{tr("Vos commandes restent toutes dans l'onglet « Historique ». Pour passer au Pro, appelez Zedeka au +228 78 27 87 44.")}</p>
        <a href="tel:+22878278744" className="inline-flex rounded-md bg-[#0e7c4a] px-3 py-2 font-semibold text-white">{tr("Appeler Zedeka")}</a>
      </div>
    </Card>
  );
}
