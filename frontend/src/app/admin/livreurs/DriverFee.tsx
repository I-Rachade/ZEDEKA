"use client";

import { useEffect, useState } from "react";
import { adminFetch } from "@/lib/admin";
import { fcfa } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, input } from "../ui";

type Sub = { id: string; plan: "DAY" | "MONTH"; count: number; days: number; amount: number; method: "CASH" | "MOBILE_MONEY" | "RETENUE"; note: string | null; startsAt: string; endsAt: string; createdAt: string };
type View = {
  mode: "COMMISSION" | "SUBSCRIPTION";
  keepFood: number;
  keepParcel: number;
  zedekaShare: number | null;
  subscriptionUntil: string | null;
  subscriptionLate: boolean;
  settings: { foodDriverCommission: number; parcelDriverCommission: number; dayPrice: number; monthPrice: number };
  subscriptions: Sub[];
};

const date = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const METHODS = { CASH: "Espèces", MOBILE_MONEY: "Mobile money", RETENUE: "Retenu sur les gains" } as const;

// Part de Zedeka sur un livreur indépendant : un pourcentage des frais de livraison, ou un abonnement.
export function DriverFee({ driverId }: { driverId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) adminFetch<View>(`/drivers/${driverId}/fee`).then(setView, (e: Error) => setError(e.message));
  }, [open, driverId]);
  const send = async (path: string, method: "PUT" | "POST", body: object) => {
    setError(null);
    try {
      setView(await adminFetch<View>(`/drivers/${driverId}${path}`, { method, body }));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className={buttonGhost}>
        {t("Part de Zedeka")}
      </button>
    );
  return (
    <div className="mt-2 space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm">
      <p className="font-semibold">{t("Part de Zedeka")}</p>
      {!view && !error && <p className="text-stone-500">{t("Chargement…")}</p>}
      {view && (
        <>
          <p className="text-stone-600">
            {view.mode === "SUBSCRIPTION"
              ? t("Abonnement : le livreur garde 100 % des frais de livraison.")
              : t("Pourcentage : le livreur garde {food} % sur les repas et {parcel} % sur les colis.", { food: view.keepFood, parcel: view.keepParcel })}
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const feeMode = f.get("feeMode") as View["mode"];
              const share = String(f.get("share") ?? "").trim();
              await send("/fee", "PUT", { feeMode, zedekaShare: feeMode === "COMMISSION" && share !== "" ? Number(share) : null });
            }}
          >
            <select name="feeMode" defaultValue={view.mode} className={input} aria-label={t("Mode")}>
              <option value="COMMISSION">{t("Pourcentage sur la livraison")}</option>
              <option value="SUBSCRIPTION">{t("Abonnement")}</option>
            </select>
            <input
              name="share"
              type="number"
              min={0}
              max={100}
              defaultValue={view.zedekaShare ?? ""}
              placeholder={t("Réglages : {food} % / {parcel} %", { food: 100 - view.settings.foodDriverCommission, parcel: 100 - view.settings.parcelDriverCommission })}
              className={`${input} w-44`}
              aria-label={t("Part de Zedeka (%)")}
            />
            <button className={button}>{t("Enregistrer")}</button>
          </form>
          <p className="text-xs text-stone-500">{t("Part de Zedeka (%) : vide pour suivre les Réglages. Ignorée en mode abonnement.")}</p>
          {view.mode === "SUBSCRIPTION" && (
            <div className="space-y-2">
              <p className={view.subscriptionLate ? "font-semibold text-red-700" : "text-emerald-700"}>
                {view.subscriptionUntil && !view.subscriptionLate
                  ? t("Abonnement payé jusqu'au {date}.", { date: date(view.subscriptionUntil) })
                  : t("Abonnement non payé.")}
              </p>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const f = new FormData(form);
                  if (await send("/subscriptions", "POST", { plan: f.get("plan"), count: Number(f.get("count")), method: f.get("method"), note: String(f.get("note") ?? "") || undefined })) form.reset();
                }}
              >
                <input name="count" type="number" min={1} max={31} required defaultValue={1} className={`${input} w-16`} aria-label={t("Nombre")} />
                <select name="plan" className={input} aria-label={t("Durée")}>
                  <option value="DAY">{t("jour(s) à {price}", { price: fcfa(view.settings.dayPrice) })}</option>
                  <option value="MONTH">{t("mois à {price}", { price: fcfa(view.settings.monthPrice) })}</option>
                </select>
                <select name="method" className={input} aria-label={t("Moyen de paiement")}>
                  {Object.entries(METHODS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {t(v)}
                    </option>
                  ))}
                </select>
                <input name="note" maxLength={200} placeholder={t("Note (facultatif)")} className={input} />
                <button className={button}>{t("Enregistrer le paiement")}</button>
              </form>
            </div>
          )}
          {view.subscriptions.length > 0 && (
            <ul className="text-stone-600">
              {view.subscriptions.map((s) => (
                <li key={s.id}>
                  {date(s.createdAt)} · {fcfa(s.amount)} · {t("{days} j, du {from} au {to}", { days: s.days, from: date(s.startsAt), to: date(s.endsAt) })} · {t(METHODS[s.method])}
                  {s.note ? ` · ${s.note}` : ""}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}
