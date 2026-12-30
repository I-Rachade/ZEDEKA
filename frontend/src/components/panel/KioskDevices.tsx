"use client";

import { useEffect, useState } from "react";
import { buttonGhost, ErrorNote } from "@/components/panel/ui";
import { fcfa } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { restaurantFetch } from "@/lib/restaurant";
import { useRestaurant, useRestaurantAction } from "@/app/restaurant/useRestaurant";

type Device = { id: string; number: number; name: string; lastSeenAt: string | null; online: boolean; ordersToday: number };
type KioskOrder = { id: string; code: string; kioskNumber: number; kioskDeviceId: string | null; kioskDeviceName: string | null; total: number; status: string; createdAt: string };

const hhmm = (iso: string) => new Date(iso).toISOString().slice(11, 16); // heure de Lomé (UTC)

// « Mes bornes » : les tablettes ouvertes sur le lien de la borne, avec leur nom, en ligne ou non, et les commandes du
// jour. Numéros d'appel communs à toutes les bornes ; chaque commande garde le nom de la borne qui l'a prise.
export default function KioskDevices() {
  const t = useT();
  const devices = useRestaurant<Device[]>("/kiosk/devices");
  const [filter, setFilter] = useState<string>("");
  const orders = useRestaurant<KioskOrder[]>(`/kiosk/orders${filter ? `?device=${encodeURIComponent(filter)}` : ""}`);
  const action = useRestaurantAction();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const reloadDevices = devices.reload;
  const reloadOrders = orders.reload;
  // Liste rafraîchie chaque minute : une borne qui s'éteint passe « hors ligne », les nouvelles commandes arrivent.
  useEffect(() => {
    const id = setInterval(() => {
      void reloadDevices();
      void reloadOrders();
    }, 60_000);
    return () => clearInterval(id);
  }, [reloadDevices, reloadOrders]);

  const list = devices.data ?? [];
  const seen = (d: Device) => {
    if (!d.lastSeenAt) return t("jamais vue");
    const min = Math.round((Date.now() - new Date(d.lastSeenAt).getTime()) / 60_000);
    return min < 1 ? t("vue à l'instant") : min < 60 ? t("vue il y a {n} min", { n: min }) : t("vue il y a {n} h", { n: Math.round(min / 60) });
  };

  return (
    <div className="space-y-3 border-t border-stone-100 pt-3">
      <div>
        <p className="font-semibold text-ink">{t("Mes bornes")}</p>
        <p className="text-sm text-stone-600">{t("Un seul lien pour toutes les bornes. Chaque tablette reçoit un nom au premier lancement. Numéros d'appel communs, remis à 1 chaque jour.")}</p>
      </div>
      {list.length === 0 ? (
        <p className="rounded-xl bg-stone-50 p-3 text-sm text-stone-600">{t("Aucune borne reliée. Ouvrez le lien sur une tablette : elle demandera son nom.")}</p>
      ) : (
        <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">
          {list.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${d.online ? "bg-emerald-500" : "bg-red-500"}`} />
              {editing?.id === d.id ? (
                <form
                  className="flex min-w-0 flex-1 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void action.run(async () => {
                      await restaurantFetch(`/kiosk/devices/${d.id}`, { method: "PATCH", body: { name: editing.name } });
                      setEditing(null);
                      await devices.reload();
                    });
                  }}
                >
                  <input autoFocus maxLength={40} value={editing.name} onChange={(e) => setEditing({ id: d.id, name: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-stone-300 px-2 py-1" />
                  <button className={buttonGhost}>{t("Enregistrer")}</button>
                  <button type="button" onClick={() => setEditing(null)} className={buttonGhost}>
                    {t("Annuler")}
                  </button>
                </form>
              ) : (
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {t("Borne {n}", { n: d.number })}
                    {d.name !== `Borne ${d.number}` && ` · ${d.name}`}
                  </p>
                  <p className="text-xs text-stone-500">
                    {d.online ? t("en ligne") : t("hors ligne")} · {seen(d)}
                  </p>
                </div>
              )}
              <p className="text-right">
                <span className="block font-bold tabular-nums">{d.ordersToday}</span>
                <span className="text-xs text-stone-500">{t("commandes aujourd'hui")}</span>
              </p>
              <button type="button" onClick={() => setEditing({ id: d.id, name: d.name })} className="text-sm font-semibold text-emerald-700">
                {t("Renommer")}
              </button>
              <button
                type="button"
                onClick={() =>
                  void action.run(async () => {
                    await restaurantFetch(`/kiosk/devices/${d.id}`, { method: "DELETE" });
                    if (filter === d.id) setFilter("");
                    await devices.reload();
                  })
                }
                className="text-sm font-semibold text-red-700"
              >
                {t("Retirer")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorNote message={action.error ?? devices.error} />

      <p className="pt-1 font-semibold text-ink">{t("Dernières commandes des bornes")}</p>
      <div className="flex flex-wrap gap-2" role="group">
        {[{ id: "", label: t("Toutes") }, ...list.map((d) => ({ id: d.id, label: d.name }))].map((f) => (
          <button key={f.id || "all"} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={`rounded-full border px-3 py-1 text-sm font-semibold ${filter === f.id ? "border-emerald-700 bg-emerald-700 text-white" : "border-stone-300"}`}>
            {f.label}
          </button>
        ))}
      </div>
      {orders.data && orders.data.length === 0 && <p className="text-sm text-stone-500">{t("Aucune commande à la borne aujourd'hui.")}</p>}
      {orders.data && orders.data.length > 0 && (
        <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 text-sm">
          {orders.data.map((o) => (
            <li key={o.id} className="flex items-center gap-3 px-3 py-2">
              <span className="w-14 font-bold">{t("N° {n}", { n: o.kioskNumber })}</span>
              <span className="min-w-0 flex-1 truncate">{o.kioskDeviceName ?? t("Borne sans nom")}</span>
              <span className="text-stone-500">{o.code}</span>
              <span className="text-stone-500 tabular-nums">{hhmm(o.createdAt)}</span>
              <span className="w-20 text-right font-semibold tabular-nums">{fcfa(o.total)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
