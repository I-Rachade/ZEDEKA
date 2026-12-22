"use client";

import { useState } from "react";
import { adminFetch } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { useAction, useAdmin } from "../useAdmin";
import { button, Card, ErrorNote, input } from "../ui";

// Solde Zedeka (backend/PORTEFEUILLE.md §11) : interrupteurs et garde-fous, directeur seul. Réglages gardés dans leur
// propre table (WalletConfig).
type Config = {
  walletEnabled: boolean;
  walletSplitEnabled: boolean;
  walletSplitSince: string | null;
  walletTopupMin: number;
  walletTopupMax: number;
  walletMaxBalance: number;
  walletDailyTopupMax: number;
  walletDailyTopupCount: number;
  walletPayoutMin: number;
  walletDailyPayoutCount: number;
  walletAdjustMax: number;
};
type NumberKey = Exclude<keyof Config, "walletEnabled" | "walletSplitEnabled" | "walletSplitSince">;

// Garde-fous acceptés par la direction le 22 décembre 2026.
const FIELDS: { key: NumberKey; label: string; help: string; max: number }[] = [
  { key: "walletTopupMin", label: "Recharge minimum (FCFA)", help: "Plus petite recharge du solde client.", max: 1_000_000 },
  { key: "walletTopupMax", label: "Recharge maximum (FCFA)", help: "Plus grosse recharge en une fois.", max: 2_000_000 },
  { key: "walletMaxBalance", label: "Solde client maximum (FCFA)", help: "Une recharge qui dépasserait ce solde est refusée.", max: 2_000_000 },
  { key: "walletDailyTopupMax", label: "Recharges par jour : total (FCFA)", help: "Total des recharges d'un client sur une journée.", max: 2_000_000 },
  { key: "walletDailyTopupCount", label: "Recharges par jour : nombre", help: "Nombre de recharges d'un client sur une journée.", max: 50 },
  { key: "walletPayoutMin", label: "Retrait minimum (FCFA)", help: "Restaurants, marchands et livreurs.", max: 1_000_000 },
  { key: "walletDailyPayoutCount", label: "Retraits par jour et par titulaire", help: "Au-delà, le retrait est refusé jusqu'au lendemain.", max: 20 },
  { key: "walletAdjustMax", label: "Correction manuelle maximum (FCFA)", help: "Plafond d'une correction faite par le directeur dans Portefeuilles.", max: 1_000_000 },
];
const SWITCHES = [
  ["walletEnabled", "Solde client : recharge et paiement", "Les clients rechargent par mobile money et paient leurs commandes avec leur code PIN. Ils ne retirent jamais."],
  ["walletSplitEnabled", "Part des pros et retraits", "La part des restaurants et marchands, et les gains des livreurs indépendants, arrivent sur leur solde ; ils retirent avec le bouton « Retirer mon argent »."],
] as const;

export default function WalletSettings() {
  const t = useT();
  const { data, error, reload } = useAdmin<Config>("/settings/wallet");
  const action = useAction();
  const [saved, setSaved] = useState<string | null>(null);

  const save = async (key: string, body: Partial<Config>) => {
    const ok = await action.run(async () => {
      await adminFetch("/settings/wallet", { method: "PATCH", body });
      await reload();
    });
    setSaved(ok ? key : null);
  };

  if (!data) return error ? <ErrorNote message={error} /> : null;
  return (
    <Card title="Solde Zedeka (portefeuille)">
      <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("N'ouvrir qu'après l'accord écrit de SEMOA et le test complet dans leur sandbox (backend/PORTEFEUILLE.md §17).")}</p>
      {SWITCHES.map(([key, label, help]) => (
        <label key={key} className="mb-3 flex items-start gap-3 text-sm">
          <input type="checkbox" checked={data[key]} onChange={(e) => save(key, { [key]: e.target.checked })} className="mt-1 h-4 w-4 accent-emerald-600" />
          <span>
            <span className="font-medium">{t(label)}</span>
            <span className="block text-stone-500">{t(help)}</span>
            {saved === key && <span className="text-emerald-700">{t("Enregistré")}</span>}
          </span>
        </label>
      ))}
      {data.walletSplitSince && <p className="mb-3 text-xs text-stone-500">{t("Gains des livreurs sur le solde depuis le {date}.", { date: new Date(data.walletSplitSince).toLocaleDateString("fr-FR", { timeZone: "UTC" }) })}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void save("limits", Object.fromEntries(FIELDS.map(({ key }) => [key, Number(f.get(key))])));
        }}
        className="space-y-4 border-t border-stone-100 pt-3"
      >
        {FIELDS.map((field) => (
          <label key={field.key} className="block text-sm">
            <span className="flex items-center justify-between gap-2 font-medium">
              {t(field.label)}
              <input name={field.key} type="number" min={0} max={field.max} defaultValue={data[field.key]} className={`${input} w-28`} />
            </span>
            <span className="text-stone-500">{t(field.help)}</span>
          </label>
        ))}
        <ErrorNote message={action.error} />
        <div className="flex items-center gap-3">
          <button className={button}>{t("Enregistrer")}</button>
          {saved === "limits" && <span className="text-sm text-emerald-700">{t("Enregistré")}</span>}
        </div>
      </form>
    </Card>
  );
}
