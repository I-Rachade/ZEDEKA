"use client";

import { useState } from "react";
import { adminFetch, formatTime } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonDanger, buttonGhost, Card, Empty, ErrorNote, input, Loading, PageHeader } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

// Montres des serveurs (2 janvier 2027, demande de Rachade) : Zedeka ajoute chaque montre avec son numéro (à coller
// sur la montre) et l'attribue à un restaurant. Le restaurant l'attribue ensuite à un serveur, dans son appli.
// Backend : adminWatchesRouter (src/watches.ts).

type Watch = {
  id: string;
  name: string;
  number: number | null;
  label: string;
  owner: "RESTAURANT" | "ZEDEKA" | null;
  waiterName: string | null;
  platform: "WEAR_OS" | "WATCH_OS" | null;
  paired: boolean;
  lastSeenAt: string | null;
  battery: number | null;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  restaurant: { id: string; name: string };
};
type Data = {
  watches: Watch[];
  restaurants: { id: string; name: string; watchesEnabled: boolean }[];
  nextNumber: number;
};

const PLATFORM: Record<string, string> = {
  WEAR_OS: "Android (Wear OS)",
  WATCH_OS: "Apple Watch",
};
// Propriétaire (2 janvier 2027) : achetée par le restaurant (elle reste chez lui) ou propriété de Zedeka.
const OWNER: Record<string, string> = {
  RESTAURANT: "Achetée par le restaurant",
  ZEDEKA: "Propriété de Zedeka",
};
// Lue il y a moins de 2 min : la montre est allumée et connectée.
const online = (w: Watch) => !!w.lastSeenAt && Date.now() - new Date(w.lastSeenAt).getTime() < 2 * 60_000;

export default function AdminWatchesPage() {
  const t = useT();
  const { data, error, reload } = useAdmin<Data>("/watches");
  const action = useAction();
  const [restaurantId, setRestaurantId] = useState("");
  const [number, setNumber] = useState("");
  const [owner, setOwner] = useState("");

  const run = (path: string, method: string, body?: Record<string, unknown>) =>
    action.run(async () => {
      await adminFetch(path, { method, body });
      await reload();
    });

  const add = () =>
    void action.run(async () => {
      await adminFetch("/watches", {
        method: "POST",
        body: {
          restaurantId,
          owner,
          ...(number.trim() ? { number: Number(number) } : {}),
        },
      });
      setNumber("");
      await reload();
    });

  const move = (w: Watch, to: string) => {
    if (!to || to === w.restaurant.id) return;
    const name = data?.restaurants.find((r) => r.id === to)?.name ?? "";
    if (!window.confirm(t("Passer la montre {label} à {name} ? Elle sera déconnectée et devra être reliée avec un nouveau code.", { label: w.label, name }))) return;
    void run(`/watches/${w.id}`, "PATCH", { restaurantId: to });
  };
  const setWatchOwner = (w: Watch, to: string) => {
    if (!to || to === w.owner) return;
    void run(`/watches/${w.id}`, "PATCH", { owner: to });
  };
  const renumber = (w: Watch) => {
    const value = window.prompt(t("Nouveau numéro de la montre {label}", { label: w.label }), String(w.number ?? ""));
    if (!value || Number(value) === w.number) return;
    void run(`/watches/${w.id}`, "PATCH", { number: Number(value) });
  };
  const newCode = (w: Watch) => {
    if (w.paired && !window.confirm(t("Un nouveau code déconnecte cette montre. Continuer ?"))) return;
    void run(`/watches/${w.id}/code`, "POST");
  };
  const remove = (w: Watch) => {
    if (
      !window.confirm(
        t("Retirer la montre {label} de {name} ? Elle ne marchera plus.", {
          label: w.label,
          name: w.restaurant.name,
        }),
      )
    )
      return;
    void run(`/watches/${w.id}`, "DELETE");
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon="watch"
        title="Montres des serveurs"
        count={data?.watches.length}
        description={t("Zedeka numérote chaque montre et l'attribue à un restaurant. Le restaurant choisit ensuite le serveur qui la porte.")}
      />
      <ErrorNote message={error ?? action.error} />

      <Card title="Ajouter une montre" icon="plus">
        <p className="mb-3 text-sm text-stone-600">
          {t("Collez le numéro sur la montre. Sur la montre, elle affiche ce numéro et non le nom du serveur. Le module Montres du restaurant s'allume tout seul.")}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            {t("Restaurant")}
            <select aria-label={t("Restaurant")} value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)} className={`${input} mt-1 w-auto min-w-56`}>
              <option value="">{t("Choisir le restaurant")}</option>
              {(data?.restaurants ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            {t("Propriétaire")}
            <select aria-label={t("Propriétaire")} value={owner} onChange={(e) => setOwner(e.target.value)} className={`${input} mt-1 w-auto min-w-56`}>
              <option value="">{t("Achetée ou prêtée ?")}</option>
              {Object.entries(OWNER).map(([k, v]) => (
                <option key={k} value={k}>
                  {t(v)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            {t("Numéro")}
            <input
              type="number"
              min={1}
              inputMode="numeric"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder={data ? String(data.nextNumber) : ""}
              className={`${input} mt-1 w-28`}
            />
          </label>
          <button type="button" className={button} disabled={!restaurantId || !owner} onClick={add}>
            {t("Ajouter")}
          </button>
        </div>
        <p className="mt-2 text-xs text-stone-500">
          {t("Numéro vide : le suivant est pris ({n}).", {
            n: data?.nextNumber ?? 1,
          })}
        </p>
      </Card>

      {!data ? (
        <Loading />
      ) : data.watches.length === 0 ? (
        <Empty>{t("Aucune montre pour l'instant.")}</Empty>
      ) : (
        <div className="space-y-2">
          {data.watches.map((w) => (
            <Card key={w.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {w.number != null ? t("Montre N° {n}", { n: w.number }) : w.name}
                    {w.paired ? (
                      <span className={`ml-2 rounded-full px-2 py-1 text-xs ${online(w) ? "bg-emerald-100 text-emerald-900" : "bg-stone-100 text-stone-700"}`}>
                        {online(w) ? t("Connectée") : t("Hors ligne")}
                      </span>
                    ) : (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-900">{t("Pas encore appairée")}</span>
                    )}
                  </p>
                  <p className={`text-xs font-semibold ${w.owner ? "text-stone-700" : "text-amber-800"}`}>{w.owner ? t(OWNER[w.owner]) : t("Propriétaire à préciser")}</p>
                  {/* Le restaurant, puis la personne qui porte la montre (demande de Rachade, 2 janvier 2027). */}
                  <p className="text-sm">
                    <strong className="font-semibold text-ink">{w.restaurant.name}</strong>
                    <span className="text-stone-600"> · {w.waiterName ?? t("aucun serveur (montre en attente)")}</span>
                  </p>
                  {w.platform && <p className="text-xs text-stone-500">{PLATFORM[w.platform]}</p>}
                  {w.battery != null && <p className={`text-xs ${w.battery < 20 ? "font-semibold text-red-700" : "text-stone-500"}`}>{t("Batterie : {n} %", { n: w.battery })}</p>}
                  {w.pairingCode && (
                    <p className="text-sm">
                      {t("Code à taper sur la montre :")} <span className="font-mono text-2xl font-bold tracking-widest">{w.pairingCode}</span>
                      <span className="block text-xs text-stone-500">
                        {t("Valable jusqu'à {time}", {
                          time: formatTime(w.pairingExpiresAt!),
                        })}
                      </span>
                    </p>
                  )}
                  <p className="text-xs text-stone-500">
                    {w.lastSeenAt
                      ? t("Dernière connexion : {date}", {
                          date: formatTime(w.lastSeenAt),
                        })
                      : t("Jamais connectée")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select key={`${w.id}-${w.owner ?? ""}`} aria-label={t("Propriétaire")} defaultValue={w.owner ?? ""} onChange={(e) => setWatchOwner(w, e.target.value)} className={`${input} w-52`}>
                    {!w.owner && <option value="">{t("Propriétaire à préciser")}</option>}
                    {Object.entries(OWNER).map(([k, v]) => (
                      <option key={k} value={k}>
                        {t(v)}
                      </option>
                    ))}
                  </select>
                  <select
                    key={`${w.id}-${w.restaurant.id}`}
                    aria-label={t("Restaurant")}
                    defaultValue={w.restaurant.id}
                    disabled={w.owner === "RESTAURANT"}
                    title={w.owner === "RESTAURANT" ? t("Achetée par le restaurant : elle reste chez lui.") : undefined}
                    onChange={(e) => move(w, e.target.value)}
                    className={`${input} w-56`}
                  >
                    {data.restaurants.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button onClick={() => renumber(w)} className={buttonGhost}>
                    {t("Numéro")}
                  </button>
                  <button onClick={() => newCode(w)} className={buttonGhost}>
                    {t("Nouveau code")}
                  </button>
                  {w.owner !== "RESTAURANT" && (
                    <button onClick={() => remove(w)} className={`${buttonDanger} px-3 py-1 text-xs`}>
                      {t("Retirer")}
                    </button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
