"use client";

import { useState } from "react";
import { adminFetch, type AdminRestaurant } from "@/lib/admin";
import { useI18n, useT } from "@/lib/i18n/client";
import { button, buttonDanger, Card, Empty, ErrorNote, input, Loading, PageHeader } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

// Serveurs locaux des restaurants, boutiques et marchands (serveur-local/README.md) : un code d'une heure pour relier un nouveau serveur à
// son restaurant, l'état de la synchronisation de chacun, et le retrait d'un serveur perdu ou remplacé.

type LocalServer = {
  id: string;
  name: string;
  createdAt: string;
  pairedAt: string | null;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  lastSeenAt: string | null;
  lastPushAt: string | null;
  lastPullAt: string | null;
  pending: number;
  version: string | null;
  schemaVersion: string | null;
  clockSkewMs: number;
  revokedAt: string | null;
  restaurant: { id: string; name: string; slug: string; kind: string } | null;
  merchant: { id: string; shopName: string } | null;
};

// Vu dans les 2 dernières minutes : le serveur synchronise (il appelle le cloud toutes les 5 s quand Internet répond).
const ONLINE_MS = 2 * 60_000;

const ownerName = (s: LocalServer) => s.restaurant?.name ?? s.merchant?.shopName ?? "—";

export default function LocalServersPage() {
  const t = useT();
  const { locale } = useI18n();
  const { data, error, reload } = useAdmin<LocalServer[]>("/local-servers");
  const { data: restaurants } = useAdmin<AdminRestaurant[]>("/restaurants");
  const { data: merchants } = useAdmin<{ id: string; shopName: string }[]>("/merchants");
  const action = useAction();
  // « r:<id> » restaurant ou boutique, « m:<id> » marchand.
  const [target, setTarget] = useState("");
  const [fresh, setFresh] = useState<{ code: string; expiresAt: string; restaurant: string } | null>(null);

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : t("jamais"));

  const createCode = () =>
    action.run(async () => {
      const [kind, id] = [target.slice(0, 1), target.slice(2)];
      const out = await adminFetch<{ code: string; expiresAt: string }>("/local-servers", { method: "POST", body: kind === "m" ? { merchantId: id } : { restaurantId: id } });
      const label = kind === "m" ? merchants?.find((m) => m.id === id)?.shopName : restaurants?.find((r) => r.id === id)?.name;
      setFresh({ ...out, restaurant: label ?? "" });
      await reload();
    });

  const revoke = (s: LocalServer) => {
    if (!window.confirm(t("Retirer « {name} » de {restaurant} ? Il ne pourra plus envoyer ni recevoir de données.", { name: s.name, restaurant: ownerName(s) }))) return;
    void action.run(async () => {
      await adminFetch(`/local-servers/${s.id}/revoke`, { method: "POST" });
      await reload();
    });
  };

  const active = (data ?? []).filter((s) => !s.revokedAt && s.pairedAt);
  const waiting = (data ?? []).filter((s) => !s.revokedAt && !s.pairedAt && s.pairingCode);

  return (
    <div className="space-y-4">
      <PageHeader icon="globe" title="Serveurs locaux" description={t("Restaurants, boutiques et marchands qui travaillent aussi sans Internet, avec un PC ou une caisse sur place.")} />
      <ErrorNote message={error ?? action.error} />

      <Card title="Relier un nouveau serveur" icon="plus">
        <p className="mb-3 text-sm text-stone-600">{t("Choisissez le commerce, puis tapez le code sur la page « Serveur local » du PC ou de la caisse (adresse http://localhost:8080/serveur-local). Le code vaut 1 heure.")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <select aria-label={t("Commerce")} value={target} onChange={(e) => setTarget(e.target.value)} className={`${input} w-auto min-w-56`}>
            <option value="">{t("Choisir le commerce")}</option>
            <optgroup label={t("Restaurants et boutiques")}>
              {(restaurants ?? []).map((r) => (
                <option key={r.id} value={`r:${r.id}`}>
                  {r.name}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("Marchands")}>
              {(merchants ?? []).map((m) => (
                <option key={m.id} value={`m:${m.id}`}>
                  {m.shopName}
                </option>
              ))}
            </optgroup>
          </select>
          <button type="button" className={button} disabled={!target} onClick={() => void createCode()}>
            {t("Créer le code")}
          </button>
        </div>
        {fresh && (
          <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
            {t("Code pour {restaurant} :", { restaurant: fresh.restaurant })} <strong className="font-mono text-lg tracking-widest">{fresh.code}</strong> · {t("valable jusqu'à {time}", { time: when(fresh.expiresAt) })}
          </p>
        )}
      </Card>

      {!data ? (
        <Loading />
      ) : (
        <Card title="Serveurs reliés" icon="globe">
          {active.length === 0 ? (
            <Empty>{"Aucun serveur local relié pour l'instant."}</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-stone-500">
                    <th className="py-2 pr-3 font-semibold">{t("Commerce")}</th>
                    <th className="py-2 pr-3 font-semibold">{t("Serveur")}</th>
                    <th className="py-2 pr-3 font-semibold">{t("État")}</th>
                    <th className="py-2 pr-3 font-semibold">{t("En attente")}</th>
                    <th className="py-2 pr-3 font-semibold">{t("Version")}</th>
                    <th className="py-2 font-semibold" />
                  </tr>
                </thead>
                <tbody>
                  {active.map((s) => {
                    const online = !!s.lastSeenAt && Date.now() - new Date(s.lastSeenAt).getTime() < ONLINE_MS;
                    return (
                      <tr key={s.id} className="border-t border-stone-100 align-top">
                        <td className="py-2.5 pr-3 font-semibold">{ownerName(s)}</td>
                        <td className="py-2.5 pr-3">{s.name}</td>
                        <td className="py-2.5 pr-3">
                          <span className={online ? "font-semibold text-emerald-700" : "font-semibold text-amber-700"}>{online ? t("synchronisé") : t("sans Internet")}</span>
                          <span className="block text-xs text-stone-500">{t("vu {time}", { time: when(s.lastSeenAt) })}</span>
                          {Math.abs(s.clockSkewMs) > 5 * 60_000 && <span className="block text-xs text-amber-700">{t("Horloge décalée de {n} min : à remettre à l'heure", { n: Math.round(s.clockSkewMs / 60_000) })}</span>}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{s.pending}</td>
                        <td className="py-2.5 pr-3 text-xs text-stone-500">{s.version ?? "—"}</td>
                        <td className="py-2.5 text-right">
                          <button type="button" className={`${buttonDanger} px-3 py-1 text-xs`} onClick={() => revoke(s)}>
                            {t("Retirer")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {waiting.length > 0 && (
            <p className="mt-3 text-xs text-stone-500">
              {t("Codes en attente :")} {waiting.map((s) => `${ownerName(s)} (${s.pairingCode})`).join(", ")}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
