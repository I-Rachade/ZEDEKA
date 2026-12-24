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
  const all = data?.filter((r) => r.kind !== "SHOP");
  // En ligne sans accès : le restaurant ne voit pas les commandes, il faut l'appeler à chaque fois.
  const [onlyUnreachable, setOnlyUnreachable] = useState(false);
  const unreachable = all?.filter((r) => r.active && r.hasAccess === false) ?? [];
  const rows = onlyUnreachable && unreachable.length ? unreachable : all;

  return (
    <div className="space-y-4">
      <PageHeader
        icon="store"
        title="Restaurants"
        count={all?.length}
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
      {unreachable.length > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <div className="min-w-0 flex-1 basis-72">
            <p className="font-semibold">{t("{n} restaurant(s) en ligne ne voient pas leurs commandes", { n: unreachable.length })}</p>
            <p>{t("Personne n'a d'accès à l'espace commerce : à chaque commande, l'équipe doit les appeler. Ouvrez la fiche, bloc « Accès restaurant », pour créer l'accès.")}</p>
          </div>
          <button onClick={() => setOnlyUnreachable((v) => !v)} aria-pressed={onlyUnreachable} className="min-h-11 rounded-lg border border-red-300 bg-surface px-3 font-semibold">
            {onlyUnreachable ? t("Tout voir") : t("Voir la liste")}
          </button>
        </div>
      )}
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
                    {r.active && r.hasAccess === false && <span className="ml-1 rounded-full bg-red-100 px-2 py-1 text-xs font-medium text-red-800">{t("Sans accès : à appeler")}</span>}
                    {r.active && r.hasAccess && !r.notified && <span className="ml-1 rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900">{t("Notifications non activées")}</span>}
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
