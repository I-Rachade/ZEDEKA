"use client";

import { useState } from "react";
import { adminFetch } from "@/lib/admin";
import { button, Card, ErrorNote, input } from "../ui";
import { useAction } from "../useAdmin";
import { useT } from "@/lib/i18n/client";

export type SignupVehicle = "MOTO" | "VELO" | "VOITURE";
export type SignupRules = Record<SignupVehicle, { accepted: boolean; documents: string[] }>;

const VEHICLES: { key: SignupVehicle; label: string }[] = [
  { key: "MOTO", label: "Moto acceptée" },
  { key: "VELO", label: "Vélo accepté" },
  { key: "VOITURE", label: "Voiture acceptée" },
];

// Inscription des livreurs indépendants (/livreur/inscription) : engins acceptés et pièces à présenter au bureau
// pour chacun. Une pièce par ligne. La page d'inscription ne propose que les engins cochés.
export function DriverSignupRules({ rules, onSaved }: { rules: SignupRules; onSaved: () => Promise<unknown> }) {
  const t = useT();
  const action = useAction();
  const [draft, setDraft] = useState(() => ({
    MOTO: { accepted: rules.MOTO.accepted, documents: rules.MOTO.documents.join("\n") },
    VELO: { accepted: rules.VELO.accepted, documents: rules.VELO.documents.join("\n") },
    VOITURE: { accepted: rules.VOITURE.accepted, documents: rules.VOITURE.documents.join("\n") },
  }));
  const [saved, setSaved] = useState(false);

  return (
    <Card title="Inscription des livreurs indépendants">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSaved(false);
          const body = Object.fromEntries(
            VEHICLES.map(({ key }) => [
              key,
              {
                accepted: draft[key].accepted,
                documents: draft[key].documents
                  .split("\n")
                  .map((d) => d.trim())
                  .filter(Boolean),
              },
            ]),
          );
          const ok = await action.run(async () => {
            await adminFetch("/settings", { method: "PATCH", body: { driverSignupRules: body } });
            await onSaved();
          });
          setSaved(!!ok);
        }}
        className="space-y-4 text-sm"
      >
        <p className="text-stone-500">
          {t("Lien d'inscription : /livreur/inscription. Cochez les engins acceptés et écrivez les pièces à présenter au bureau, une par ligne. Le Zed (moto-taxi) garde son inscription à part.")}
        </p>
        {VEHICLES.map(({ key, label }) => (
          <div key={key} className="space-y-2 rounded-xl border border-stone-200 p-3">
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={draft[key].accepted}
                onChange={(e) => setDraft((d) => ({ ...d, [key]: { ...d[key], accepted: e.target.checked } }))}
                className="h-4 w-4 accent-emerald-600"
              />
              {t(label)}
            </label>
            <label className="block">
              <span className="text-stone-500">{t("Pièces à présenter (une par ligne)")}</span>
              <textarea
                value={draft[key].documents}
                onChange={(e) => setDraft((d) => ({ ...d, [key]: { ...d[key], documents: e.target.value } }))}
                disabled={!draft[key].accepted}
                rows={3}
                className={`${input} disabled:opacity-50`}
              />
            </label>
          </div>
        ))}
        <ErrorNote message={action.error} />
        <div className="flex items-center gap-3">
          <button className={button}>{t("Enregistrer")}</button>
          {saved && <span className="text-emerald-700">{t("Enregistré")}</span>}
        </div>
      </form>
    </Card>
  );
}
