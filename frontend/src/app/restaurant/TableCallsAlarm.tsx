"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/panel/icons";
import { useRinging } from "@/components/panel/partner";
import { restaurantFetch, type Me, type PanelTableCall } from "@/lib/restaurant";
import { useRestaurant } from "./useRestaurant";
import { refreshPulse, usePulse } from "./pulse";
import { useT } from "@/lib/i18n/client";

// Sonnerie de table, dans tout l'espace restaurant (mode caisse compris) : un bandeau par table qui appelle.
// Ça sonne tant qu'un appel attend « J'arrive » ; plus vite quand la relance de 2 min est passée.
export default function TableCallsAlarm() {
  const t = useT();
  // Appels lus par le pouls du cadre (toutes les 5 s), sans minuterie propre.
  const all = usePulse()?.calls ?? [];
  const me = useRestaurant<Me>("/me");
  const role = me.data?.account.role;
  // « Plat prêt » lancé par la cuisine : bandeau chez les serveurs seulement ; la cuisine le suit sur la commande.
  const calls = role === "WAITER" ? all : all.filter((c) => c.kind !== "SERVE");
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);

  const waiting = calls.filter((c) => c.status === "OPEN");
  // Appel d'une table qui a son serveur : seul ce serveur sonne ; ses collègues en renfort après la relance (2 min),
  // le gérant et la manageuse ensuite (4 min). Sans serveur attribué, tout le monde sonne (comme avant).
  const ringing = waiting.filter((c) => c.ring ?? (c.mine !== false || c.reminded));
  const late = ringing.some((c) => c.reminded || c.escalated);
  // Le gérant et la manageuse envoient un serveur à une table qui attend.
  const canSend = role === "OWNER" || role === "MANAGER";
  const [picking, setPicking] = useState<string | null>(null);
  const [waiters, setWaiters] = useState<{ id: string; name: string }[] | null>(null);
  const soundBlocked = useRinging(ringing.length > 0, late ? 1200 : 2500);

  // « Mes tables » du serveur montre déjà ces appels en grand : la sonnerie suffit, sans les bandeaux par-dessus.
  const onMyTables = usePathname() === "/restaurant/mes-tables";
  if (!calls.length) return null;
  if (onMyTables)
    return soundBlocked && ringing.length > 0 ? (
      <p className="fixed inset-x-3 top-3 z-50 mx-auto max-w-xl rounded-lg bg-night/90 px-3 py-2 text-center text-sm text-white">{t("Touchez l'écran une fois pour activer la sonnerie.")}</p>
    ) : null;

  const act = async (c: PanelTableCall, to: "ack" | "done") => {
    setBusy(c.id);
    await restaurantFetch(`/table-calls/${c.id}/${to}`, { method: "POST" }).catch(() => {});
    refreshPulse();
    setBusy(null);
  };
  const pick = async (c: PanelTableCall) => {
    setPicking(picking === c.id ? null : c.id);
    if (!waiters) {
      const team = await restaurantFetch<{ id: string; name: string; role: string; active: boolean }[]>("/team").catch(() => null);
      setWaiters((team ?? []).filter((m) => m.role === "WAITER" && m.active).map((m) => ({ id: m.id, name: m.name })));
    }
  };
  const send = async (c: PanelTableCall, waiterId: string) => {
    setBusy(c.id);
    await restaurantFetch(`/table-calls/${c.id}/send`, { method: "POST", body: { waiterId } }).catch(() => {});
    setPicking(null);
    refreshPulse();
    setBusy(null);
  };
  const what = (c: PanelTableCall) => {
    if (c.kind === "BILL") return c.payment === "MOBILE_MONEY" ? t("Addition · mobile money") : c.payment === "CASH" ? t("Addition · espèces") : t("Addition");
    if (c.kind === "OTHER") return c.note ?? t("Demande");
    if (c.kind === "SERVICE" || c.kind === "SERVE") return c.label;
    return t("Appel serveur");
  };
  const waited = (c: PanelTableCall) => Math.floor((now - Date.parse(c.waitingSince ?? c.rungAt)) / 60_000);
  const ago = (iso: string) => {
    const min = Math.floor((now - Date.parse(iso)) / 60_000);
    return min < 1 ? t("à l'instant") : t("il y a {n} min", { n: min });
  };

  return (
    <div role="region" aria-label={t("Appels des tables")} className="fixed inset-x-3 top-3 z-50 mx-auto flex max-w-xl flex-col gap-2 print:hidden">
      {calls.map((c) => {
        const open = c.status === "OPEN";
        const red = open && (c.escalated || (c.reminded && c.ring));
        return (
          <div
            key={c.id}
            role={open ? "alert" : "status"}
            className={`rounded-2xl p-3 shadow-[0_8px_30px_rgb(0_0_0/0.25)] ${open ? (red ? "bg-red-600 text-white" : "bg-sun text-ink-deep") : "bg-emerald-700 text-white"}`}
          >
            <div className="flex items-center gap-3">
            <span className={`relative grid h-14 min-w-14 shrink-0 place-items-center rounded-xl px-2 text-2xl font-extrabold ${open ? "bg-white/90 text-ink-deep" : "bg-white/15"}`}>
              {open && <span className="anim-wave absolute inset-0 rounded-xl border-2 border-white" aria-hidden="true" />}
              {c.tableNumber}
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 font-bold">
                <Icon name={c.kind === "BILL" ? "receipt" : "bell"} className={`h-4 w-4 shrink-0 ${open ? "anim-shake" : ""}`} />
                {t("Table {number}", { number: c.tableNumber })}
                {open && c.reminded && !c.escalated && <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs">{t("Toujours en attente")}</span>}
              </p>
              <p className="truncate text-[15px]">{what(c)}</p>
              <p className="text-xs opacity-80">
                {open ? (c.escalated ? t("Attend depuis {n} min", { n: waited(c) }) : ago(c.rungAt)) : c.ackBy ? t("{name} y va", { name: c.ackBy }) : t("Pris en charge")}
                {open && c.waiterName && c.mine === false
                  ? ` · ${c.reminded ? t("{name} ne répond pas", { name: c.waiterName.split(" ")[0] }) : t("pour {name}", { name: c.waiterName })}`
                  : ""}
              </p>
            </div>
            {open ? (
              <button disabled={busy === c.id} onClick={() => act(c, "ack")} className="shrink-0 rounded-xl bg-ink-deep px-4 py-3 font-bold text-white disabled:opacity-60">
                {c.mine === false ? t("J'y vais") : t("J'arrive")}
              </button>
            ) : (
              <button disabled={busy === c.id} onClick={() => act(c, "done")} className="shrink-0 rounded-xl bg-white px-4 py-3 font-bold text-emerald-800 disabled:opacity-60">
                {t("Fait")}
              </button>
            )}
            </div>
            {open && c.escalated && canSend && (
              <div className="mt-2">
                <button disabled={busy === c.id} onClick={() => pick(c)} className="w-full rounded-xl bg-white/15 px-3 py-2 text-sm font-semibold">
                  {t("Envoyer un serveur")}
                </button>
                {picking === c.id && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {waiters === null ? (
                      <span className="text-sm opacity-80">{t("Chargement…")}</span>
                    ) : waiters.length === 0 ? (
                      <span className="text-sm opacity-80">{t("Aucun serveur dans l'équipe.")}</span>
                    ) : (
                      waiters.map((w) => (
                        <button key={w.id} disabled={busy === c.id} onClick={() => send(c, w.id)} className="rounded-xl bg-white px-3 py-2 text-sm font-bold text-red-700">
                          {w.name}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {soundBlocked && ringing.length > 0 && <p className="rounded-lg bg-night/90 px-3 py-2 text-center text-sm text-white">{t("Touchez l'écran une fois pour activer la sonnerie.")}</p>}
    </div>
  );
}
