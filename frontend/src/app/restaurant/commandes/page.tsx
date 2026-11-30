"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import DataTable, { type Column } from "@/components/panel/DataTable";
import { Icon } from "@/components/panel/icons";
import {
  STATUS_LABEL,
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
import OrderBoard from "./OrderBoard";
import { useRestaurant } from "../useRestaurant";
import type { T } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";

type Tab = OrderStatus | "ALL";
const TABS: Tab[] = [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
  "ALL",
];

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
  const urlTab = params.get("statut") as Tab | null;
  const [tab, setTab] = useState<Tab>(
    urlTab && TABS.includes(urlTab) ? urlTab : urlQ ? "ALL" : "PENDING",
  );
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
    if (urlTab && TABS.includes(urlTab)) {
      setTab(urlTab);
      setView("LIST");
    } else if (!urlQ) setView("LIVE");
  }, [urlTab, urlQ]);

  const filter = new URLSearchParams(q ? { q } : {});
  const listParams = new URLSearchParams(filter);
  if (tab !== "ALL") listParams.set("status", tab);
  const orders = useRestaurant<RestaurantOrder[]>(`/orders?${listParams}`);
  const counts = useRestaurant<Record<Tab, number>>(`/orders/counts?${filter}`);
  const { reload: reloadOrders } = orders;
  const { reload: reloadCounts } = counts;
  const refresh = useCallback(
    () => (reloadOrders(), reloadCounts(), setBoardKey((k) => k + 1)),
    [reloadOrders, reloadCounts],
  );
  useOnNewOrder(refresh);

  return (
    <div>
      <PageHeader
        icon="orders"
        title="Commandes"
        count={counts.data?.ALL}
        description="Acceptez les nouvelles commandes, suivez la préparation et signalez quand elles sont prêtes."
        actions={
          <>
            <button onClick={refresh} className={buttonGhost}>
              {tr("Actualiser")}
            </button>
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
              label: t === "ALL" ? "Toutes" : STATUS_LABEL[t],
              count: counts.data?.[t],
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
export function KitchenUpsell() {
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
