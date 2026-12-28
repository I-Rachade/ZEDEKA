"use client";

import { useEffect, useState } from "react";
import { Empty, ErrorNote, Loading, PageHeader } from "@/components/panel/ui";
import { restaurantFetch, type MyTables, type PanelTableCall } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";
import { refreshPulse, usePulse } from "../pulse";

// « Mes tables » du serveur ou de la serveuse (28 décembre 2026) : les appels et demandes de ses tables (attribuées à
// la table ou à sa zone) et de celles sans serveur, puis les commandes de ses tables à servir. Son téléphone sonne pour
// ses tables seulement. Sans réponse (2 min par défaut), ses collègues sont prévenus et voient l'appel en « Renfort
// demandé » ; puis le gérant.
export default function MyTablesPage() {
  const { data, error, reload } = useRestaurant<MyTables>("/my-tables");
  const action = useRestaurantAction();
  const pulse = usePulse();
  const t = useT();
  const [now, setNow] = useState(() => Date.now());

  // Relu à chaque pouls (5 s) : nouvel appel, relance, serveur envoyé par le gérant, commande prête.
  const version = pulse ? `${pulse.version}|${pulse.calls.map((c) => [c.id, c.status, c.waiterId, c.reminded, c.escalated, c.sentBy].join(":")).join(",")}` : "";
  useEffect(() => {
    if (version) void reload();
  }, [version, reload]);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  const act = (c: PanelTableCall, to: "ack" | "done") =>
    action.run(async () => {
      await restaurantFetch(`/table-calls/${c.id}/${to}`, { method: "POST" });
      refreshPulse();
      await reload();
    });
  const served = (id: string) =>
    action.run(async () => {
      await restaurantFetch(`/orders/${id}/status`, { method: "POST", body: { status: "DELIVERED" } });
      refreshPulse();
      await reload();
    });
  const ago = (iso: string) => {
    const min = Math.floor((now - Date.parse(iso)) / 60_000);
    return min < 1 ? t("à l'instant") : t("il y a {n} min", { n: min });
  };
  const zoneOf = (n: number) => data.tables.find((x) => x.number === n)?.zone;
  const help = data.calls.filter((c) => c.help && c.status === "OPEN");
  const own = data.calls.filter((c) => !(c.help && c.status === "OPEN"));
  const open = own.filter((c) => c.status === "OPEN").length;
  const STEP: Record<MyTables["orders"][number]["status"], string> = { CONFIRMED: t("Acceptée"), PREPARING: t("En cuisine"), READY: t("Prête en cuisine") };

  return (
    <div className="space-y-4">
      <PageHeader
        icon="bell"
        title="Mes tables"
        count={open || undefined}
        description={
          data.tables.length
            ? t("Vos tables : {list}. Votre téléphone sonne quand un client de ces tables vous appelle.", {
                list: data.tables.map((x) => (x.zone ? `${x.number} (${x.zone})` : String(x.number))).join(", "),
              })
            : t("Aucune table ne vous est attribuée. Demandez au gérant de vous donner une zone ou des tables.")
        }
      />
      <ErrorNote message={action.error} />

      {help.length > 0 && (
        <section aria-label={t("Renfort demandé")} className="space-y-2">
          <h2 className="px-1 text-xs font-bold uppercase tracking-wide text-stone-500">{t("Renfort demandé")}</h2>
          {help.map((c) => (
            <div key={c.id} className={`rounded-2xl border-2 p-3 ${c.escalated ? "border-red-500 bg-red-50" : "border-sun bg-sun-soft/50"}`}>
              {c.waiterName && (
                <span className={`mb-2 inline-block rounded-full px-2 py-0.5 text-xs font-bold ${c.escalated ? "bg-red-600 text-white" : "bg-sun text-ink-deep"}`}>
                  {t("{name} ne répond pas", { name: c.waiterName.split(" ")[0] })}
                </span>
              )}
              <div className="flex items-center gap-3">
                <span className={`grid h-12 min-w-12 place-items-center rounded-xl px-2 text-xl font-extrabold ${c.escalated ? "bg-red-600 text-white" : "bg-sun text-ink-deep"}`}>{c.tableNumber}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-ink">{c.label}</p>
                  <p className="text-sm text-stone-600">
                    {[t("Table {number}", { number: c.tableNumber }), t("attend depuis {n} min", { n: Math.max(1, Math.floor((now - Date.parse(c.waitingSince ?? c.rungAt)) / 60_000)) })].join(" · ")}
                  </p>
                </div>
              </div>
              <button onClick={() => act(c, "ack")} className="mt-3 w-full rounded-xl bg-emerald-600 px-4 py-3 text-[17px] font-bold text-white">
                {t("J'y vais à sa place")}
              </button>
            </div>
          ))}
        </section>
      )}

      <section aria-label={t("Appels")} className="space-y-2">
        {help.length > 0 && <h2 className="px-1 text-xs font-bold uppercase tracking-wide text-stone-500">{t("Mes tables")}</h2>}
        {own.length === 0 ? (
          <Empty>{t("Aucun appel pour le moment.")}</Empty>
        ) : (
          own.map((c) => {
            const waiting = c.status === "OPEN";
            const zone = zoneOf(c.tableNumber);
            // Pris par un collègue ou un responsable : son prénom à la place de « vous y allez ».
            const taker = c.ackBy && c.ackBy.split(" ")[0];
            return (
              <div key={c.id} className={`rounded-2xl border-2 p-3 ${waiting ? (c.reminded || c.sentBy ? "border-red-500 bg-red-50" : "border-sun bg-sun-soft/50") : "border-emerald-200 bg-emerald-50"}`}>
                {waiting && c.sentBy && (
                  <span className="mb-2 inline-block rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{t("Envoyé par {name}", { name: c.sentBy.split(" ")[0] })}</span>
                )}
                <div className="flex items-center gap-3">
                  <span className={`grid h-12 min-w-12 place-items-center rounded-xl px-2 text-xl font-extrabold ${waiting ? "bg-sun text-ink-deep" : "bg-emerald-600 text-white"}`}>{c.tableNumber}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-ink">{c.label}</p>
                    <p className="text-sm text-stone-600">
                      {[t("Table {number}", { number: c.tableNumber }), zone, waiting ? ago(c.rungAt) : taker ? t("{name} y va", { name: taker }) : t("vous y allez"), c.waiterId ? null : t("sans serveur attribué")].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
                {waiting ? (
                  <button onClick={() => act(c, "ack")} className="mt-3 w-full rounded-xl bg-emerald-600 px-4 py-3 text-[17px] font-bold text-white">
                    {t("J'arrive")}
                  </button>
                ) : (
                  <button onClick={() => act(c, "done")} className="mt-3 w-full rounded-xl border border-stone-300 bg-surface px-4 py-3 font-semibold text-stone-700">
                    {t("Fait")}
                  </button>
                )}
              </div>
            );
          })
        )}
      </section>

      {data.orders.length > 0 && (
        <section aria-label={t("Commandes à servir")} className="space-y-2">
          <h2 className="px-1 text-xs font-bold uppercase tracking-wide text-stone-500">{t("Commandes à servir")}</h2>
          {data.orders.map((o) => (
            <div key={o.id} className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-surface p-3">
              <span className="grid h-11 min-w-11 place-items-center rounded-xl bg-stone-100 px-2 text-lg font-bold">{o.tableNumber}</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {t("Table {number}", { number: o.tableNumber })} · {o.code}
                </p>
                <p className="truncate text-sm text-stone-600">{o.items.map((i) => `${i.quantity} × ${i.name}${i.variantName ? ` (${i.variantName})` : ""}`).join(", ")}</p>
                <p className={`text-xs font-semibold ${o.status === "READY" ? "text-emerald-700" : "text-stone-500"}`}>{STEP[o.status]}</p>
              </div>
              {o.status === "READY" && (
                <button onClick={() => served(o.id)} className="shrink-0 rounded-xl bg-emerald-600 px-4 py-3 font-bold text-white">
                  {t("Servie")}
                </button>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
