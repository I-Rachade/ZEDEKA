"use client";

import Link from "next/link";
import { useState } from "react";
import { type AdminRestaurant } from "@/lib/admin";
import { button, ErrorNote, Loading, PageHeader } from "../ui";
import { useAdmin } from "../useAdmin";
import { useT } from "@/lib/i18n/client";
import { pricing } from "./CommerceKind";
import { NewCommerce } from "./NewCommerce";

// Restaurants seulement. Les boutiques (catalogue et envois de colis) sont sur la page Boutiques (/admin/marchands).
export default function RestaurantsPage() {
  const { data, error } = useAdmin<AdminRestaurant[]>("/restaurants");
  const [adding, setAdding] = useState(false);
  const t = useT();
  const rows = data?.filter((r) => r.kind !== "SHOP");

  return (
    <div className="space-y-4">
      <PageHeader
        icon="store"
        title="Restaurants"
        count={rows?.length}
        description="Les restaurants partenaires, leur carte, leur QR code et leur accès à l'espace commerce. Les boutiques sont sur la page Boutiques."
        actions={
          !adding && (
            <button onClick={() => setAdding(true)} className={button}>
              {t("Ajouter")}
            </button>
          )
        }
      />
      {adding && <NewCommerce kind="RESTAURANT" onClose={() => setAdding(false)} />}
      <ErrorNote message={error} />
      {!rows ? (
        <Loading />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/admin/restaurants/${r.id}`} className="flex items-center justify-between rounded-xl bg-surface p-4 shadow-sm">
                <div>
                  <p className="font-semibold">
                    {r.name} {!r.active && <span className="text-sm font-normal text-stone-500">{t("(inactif)")}</span>}{" "}
                    {r.locationState && r.locationState !== "SET" && (
                      <span className={`ml-1 rounded-full px-2 py-1 text-xs font-medium ${r.locationState === "REQUESTED" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800"}`}>
                        {r.locationState === "REQUESTED" ? t("Position demandée") : t("Position manquante")}
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-stone-500">
                    {r.address}
                    {r.zone ? ` · ${r.zone.name.split(" – ")[0]}` : ""} · {t("{n} plats", { n: r._count?.menuItems ?? 0 })} · {pricing(r, t)}
                  </p>
                </div>
                <span className="text-sm text-stone-600">{t("{n} commandes", { n: r._count?.orders ?? 0 })}
                  {r.rating ? <span className="block text-right text-amber-600">★ {r.rating.toFixed(1)} ({r.ratingCount})</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
