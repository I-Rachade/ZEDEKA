"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import type { AdminOrder, Driver } from "@/lib/admin";
import { adminFetch } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { useLiveRefresh } from "@/lib/live";
import type { DispatchMapData } from "./dispatch/DispatchMap";
import { Card, ErrorNote } from "./ui";
import { useAction, useAdmin } from "./useAdmin";

const DispatchMap = dynamic(() => import("./dispatch/DispatchMap"), { ssr: false });

type Dispatch = { map?: DispatchMapData; unassigned: AdminOrder[]; ongoing: AdminOrder[]; drivers: Driver[] };

// Carte en direct sur le tableau de bord (écran validé le 25/12) : livreurs, restaurants et commandes à affecter.
// Une commande en rouge touchée propose les livreurs libres les plus proches, avec « Affecter ».
export default function HomeLiveMap() {
  const t = useT();
  const { data, reload } = useAdmin<Dispatch>("/dispatch");
  const action = useAction();
  useLiveRefresh(reload, { every: 15_000 });
  // Sans accès à la répartition (rôle limité), la carte ne s'affiche pas.
  if (!data?.map) return null;
  return (
    <Card
      title="Carte en direct"
      action={
        <Link href="/admin/dispatch" className="hit text-sm text-emerald-700">
          {t("Répartition")}
        </Link>
      }
    >
      <ErrorNote message={action.error} />
      <DispatchMap
        compact
        map={data.map}
        unassigned={data.unassigned}
        ongoing={data.ongoing}
        drivers={data.drivers}
        onAssign={(id, driverId) =>
          action.run(async () => {
            await adminFetch(`/orders/${id}`, { method: "PATCH", body: { driverId } });
            await reload();
          })
        }
      />
      <p className="mt-2 text-xs text-stone-500">{t("Touchez une commande en rouge pour l'affecter au livreur libre le plus proche.")}</p>
    </Card>
  );
}
