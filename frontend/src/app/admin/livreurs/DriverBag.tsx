"use client";

import { useEffect, useState } from "react";
import { adminFetch } from "@/lib/admin";
import { fcfa } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, input } from "../ui";

type Payment = { id: string; amount: number; method: "CASH" | "MOBILE_MONEY" | "RETENUE"; note: string | null; createdAt: string };
type Bag = {
  id: string;
  ref: string;
  issuedAt: string;
  startFee: number;
  monthlyFee: number;
  returnedAt: string | null;
  payments: Payment[];
  balance: { due: number; paid: number; owed: number; late: boolean; next: { dueAt: string; amount: number } | null };
};
type View = { settings: { startFee: number; monthlyFee: number; value: number }; bags: Bag[] };

const date = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const METHODS = { CASH: "Espèces", MOBILE_MONEY: "Mobile money", RETENUE: "Retenu sur les gains" } as const;

// Sac de livraison prêté à un livreur indépendant (contrat, article 5) : remise, forfaits payés, retour.
export function DriverBag({ driverId }: { driverId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) adminFetch<View>(`/drivers/${driverId}/bag`).then(setView, (e: Error) => setError(e.message));
  }, [open, driverId]);
  const send = async (path: string, body: object) => {
    setError(null);
    try {
      setView(await adminFetch<View>(`/drivers/${driverId}/bag${path}`, { method: "POST", body }));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className={buttonGhost}>
        {t("Sac de livraison")}
      </button>
    );
  const current = view?.bags.find((b) => !b.returnedAt) ?? null;
  return (
    <div className="mt-2 space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm">
      <p className="font-semibold">{t("Sac de livraison")}</p>
      {!view && !error && <p className="text-stone-500">{t("Chargement…")}</p>}
      {view && (
        <p className="text-stone-600">
          {t("Contrat : {start} à la remise (2 premiers mois), puis {month} à la fin de chaque mois. Valeur en cas de perte : {value}.", {
            start: fcfa(view.settings.startFee),
            month: fcfa(view.settings.monthlyFee),
            value: view.settings.value > 0 ? fcfa(view.settings.value) : t("à fixer dans les réglages"),
          })}
        </p>
      )}
      {current ? (
        <div className="space-y-2">
          <p>
            {t("Sac {ref}, remis le {date}.", { ref: current.ref, date: date(current.issuedAt) })}{" "}
            <span className={current.balance.late ? "font-semibold text-red-700" : current.balance.owed > 0 ? "font-semibold text-amber-800" : "text-emerald-700"}>
              {current.balance.owed > 0
                ? t("Reste à payer : {amount}{late}", { amount: fcfa(current.balance.owed), late: current.balance.late ? t(" (en retard de plus de 7 jours)") : "" })
                : t("À jour")}
            </span>
          </p>
          {current.balance.next && <p className="text-stone-600">{t("Prochain forfait : {amount} le {date}.", { amount: fcfa(current.balance.next.amount), date: date(current.balance.next.dueAt) })}</p>}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              if (await send("/payments", { amount: Number(f.get("amount")), method: f.get("method"), note: String(f.get("note") ?? "") || undefined })) form.reset();
            }}
          >
            <input name="amount" type="number" min={1} required defaultValue={current.balance.owed || current.monthlyFee} className={`${input} w-28`} aria-label={t("Montant (FCFA)")} />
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
          {current.payments.length > 0 && (
            <ul className="text-stone-600">
              {current.payments.map((p) => (
                <li key={p.id}>
                  {date(p.createdAt)} · {fcfa(p.amount)} · {t(METHODS[p.method])}
                  {p.note ? ` · ${p.note}` : ""}
                </li>
              ))}
            </ul>
          )}
          <button
            onClick={() => {
              const condition = window.prompt(t("Sac rendu : état à la restitution ?"));
              if (condition !== null) send("/return", { condition });
            }}
            className={buttonGhost}
          >
            {t("Enregistrer le retour du sac")}
          </button>
        </div>
      ) : (
        view && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              await send("", { ref: f.get("ref"), issuedAt: f.get("issuedAt"), condition: String(f.get("condition") ?? "") || undefined });
            }}
          >
            <input name="ref" required maxLength={40} placeholder={t("N° du sac")} className={`${input} w-28`} />
            <input name="issuedAt" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} className={input} aria-label={t("Date de remise")} />
            <input name="condition" maxLength={200} placeholder={t("État à la remise")} className={input} />
            <button className={button}>{t("Remettre un sac")}</button>
          </form>
        )
      )}
      {view && view.bags.filter((b) => b.returnedAt).length > 0 && (
        <p className="text-xs text-stone-500">
          {view.bags
            .filter((b) => b.returnedAt)
            .map((b) => t("Sac {ref} rendu le {date}", { ref: b.ref, date: date(b.returnedAt!) }))
            .join(" · ")}
        </p>
      )}
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}
