"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import PinField from "@/components/PinField";
import { Icon } from "@/components/panel/icons";
import { input, primary } from "@/app/app/ui";
import { writeStored } from "@/lib/device";
import { APPLICATION_KEY, driverPublic, driverPublicGet, type Application, type SignupVehicle } from "@/lib/driver";
import { LanguageSwitch, useT } from "@/lib/i18n/client";

type Step = { name: "phone" } | { name: "details"; phone: string; devCode?: string };

const shownPhone = (phone: string) => phone.replace(/^\+228(\d{2})(\d{2})(\d{2})(\d{2})$/, "$1 $2 $3 $4");

const VEHICLE: Record<SignupVehicle["vehicle"], { label: string; plate: string | null }> = {
  MOTO: { label: "Moto", plate: "Plaque de la moto" },
  VELO: { label: "Vélo", plate: null },
  VOITURE: { label: "Voiture", plate: "Plaque de la voiture" },
};

// Inscription d'un livreur indépendant (livraison de repas et de colis), séparée de celle des conducteurs Zed
// (/livreur/zed/inscription). Numéro vérifié par code, nom, engin parmi ceux acceptés dans les réglages, plaque et
// PIN. Les pièces demandées pour l'engin se présentent au bureau ; l'équipe valide dans Livreurs.
export default function DriverSignup() {
  const router = useRouter();
  const t = useT();
  const [step, setStep] = useState<Step>({ name: "phone" });
  const [vehicles, setVehicles] = useState<SignupVehicle[] | null>(null);
  const [vehicle, setVehicle] = useState<SignupVehicle["vehicle"] | null>(null);
  const [error, setError] = useState<{ message: string; login?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    driverPublicGet<{ vehicles: SignupVehicle[] }>("/signup/rules")
      .then((r) => {
        setVehicles(r.vehicles);
        if (r.vehicles.length === 1) setVehicle(r.vehicles[0].vehicle);
      })
      .catch(() => setVehicles([]));
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      const err = e as Error & { login?: boolean };
      setError({ message: err.message, login: err.login });
    } finally {
      setBusy(false);
    }
  }

  const chosen = vehicles?.find((v) => v.vehicle === vehicle) ?? null;
  const plateLabel = vehicle ? VEHICLE[vehicle].plate : null;

  return (
    <div className="flex min-h-screen flex-col px-5 py-8">
      <div className="mb-6 flex items-center gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-700 text-white">
          <Icon name="rider" className="h-6 w-6" />
        </span>
        <div className="flex-1">
          <p className="text-lg font-bold">{t("Devenir livreur indépendant")}</p>
          <p className="text-sm text-stone-500">{t("Livraison de repas et de colis à Lomé")}</p>
        </div>
        <LanguageSwitch />
      </div>

      <ol className="mb-6 grid grid-cols-3 gap-2 text-center text-xs font-semibold">
        {["Numéro", "Dossier", "Vérification"].map((label, i) => {
          const done = (step.name === "details" ? 1 : 0) >= i;
          return (
            <li key={label} className={`rounded-full px-2 py-2 ${done ? "bg-emerald-600 text-white" : "bg-stone-200 text-stone-500"}`}>
              {i + 1}. {t(label)}
            </li>
          );
        })}
      </ol>

      {step.name === "phone" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const phone = String(new FormData(e.currentTarget).get("phone") ?? "").trim();
            run(async () => {
              const r = await driverPublic<{ phone: string; devCode?: string }>("/signup/otp", { phone });
              setStep({ name: "details", phone: r.phone, devCode: r.devCode });
            });
          }}
          className="space-y-4"
        >
          <div>
            <h1 className="text-2xl font-bold">{t("Votre numéro")}</h1>
            <p className="text-sm text-stone-600">{t("Nous envoyons un code par WhatsApp ou SMS pour le vérifier. Zedeka vous appellera sur ce numéro.")}</p>
          </div>
          <div className="flex items-stretch gap-2">
            <span className="grid place-items-center rounded-xl border border-stone-300 bg-stone-100 px-3 font-medium">+228</span>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              required
              placeholder="90 00 00 00"
              aria-label={t("Numéro de téléphone")}
              className={input}
              autoFocus
            />
          </div>
          {error && (
            <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
              <p>{error.message}</p>
              {error.login && (
                <Link href="/livreur/connexion" className="mt-1 inline-block font-semibold underline">
                  {t("Se connecter")}
                </Link>
              )}
            </div>
          )}
          <button disabled={busy} className={primary}>
            {busy ? t("Envoi…") : t("Recevoir le code")}
          </button>
          <ul className="space-y-2 rounded-2xl bg-surface p-4 text-sm text-stone-600">
            <li>✓ {t("Vous livrez des repas et des colis dans Lomé.")}</li>
            <li>✓ {t("Vous choisissez quand vous êtes en ligne.")}</li>
            <li>✓ {t("Vous passez au bureau avec vos pièces, l'équipe valide votre compte.")}</li>
          </ul>
        </form>
      )}

      {step.name === "details" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run(async () => {
              if (!vehicle) throw new Error(t("Choisissez votre engin"));
              const r = await driverPublic<{ application: Application }>("/signup", {
                phone: step.phone,
                code: String(f.get("code") ?? "").trim(),
                name: String(f.get("name") ?? "").trim(),
                vehicle,
                plate: plateLabel ? String(f.get("plate") ?? "").trim() : undefined,
                pin: String(f.get("pin") ?? ""),
                acceptTerms: f.get("terms") === "on",
              });
              writeStored(APPLICATION_KEY, r.application);
              router.replace("/livreur/candidature");
            });
          }}
          className="space-y-4"
        >
          <div>
            <h1 className="text-2xl font-bold">{t("Votre dossier")}</h1>
            <p className="text-sm text-stone-600">{t("Code envoyé au {phone}.", { phone: shownPhone(step.phone) })}</p>
          </div>
          {step.devCode && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t("Mode test : votre code est {code}", { code: step.devCode })}</p>}
          <label className="block">
            <span className="mb-2 block text-[13px] font-medium text-stone-600">{t("Code reçu par WhatsApp ou SMS")}</span>
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required className={input} defaultValue={step.devCode} />
          </label>
          <label className="block">
            <span className="mb-2 block text-[13px] font-medium text-stone-600">{t("Nom et prénom")}</span>
            <input name="name" autoComplete="name" required minLength={3} maxLength={80} className={input} />
          </label>
          <fieldset>
            <legend className="mb-2 block text-[13px] font-medium text-stone-600">{t("Votre engin")}</legend>
            {vehicles === null ? (
              <p className="text-sm text-stone-500">{t("Chargement…")}</p>
            ) : vehicles.length === 0 ? (
              <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{t("Les inscriptions sont fermées pour le moment. Contactez l'équipe Zedeka.")}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {vehicles.map((v) => (
                  <button
                    key={v.vehicle}
                    type="button"
                    aria-pressed={vehicle === v.vehicle}
                    onClick={() => setVehicle(v.vehicle)}
                    className={`rounded-xl border-2 px-2 py-3 text-sm font-semibold ${vehicle === v.vehicle ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-stone-200"}`}
                  >
                    {t(VEHICLE[v.vehicle].label)}
                  </button>
                ))}
              </div>
            )}
          </fieldset>
          {plateLabel && (
            <label className="block">
              <span className="mb-2 block text-[13px] font-medium text-stone-600">{t(plateLabel)}</span>
              <input name="plate" required minLength={3} maxLength={20} placeholder="TG 1234 AB" className={`${input} uppercase`} />
            </label>
          )}
          <PinField name="pin" label={t("Choisissez votre code PIN")} hint={t("4 chiffres")} />
          {chosen && chosen.documents.length > 0 && (
            <div className="rounded-xl bg-stone-50 p-3 text-sm text-stone-700">
              <p className="font-medium">{t("Pièces à présenter au bureau Zedeka :")}</p>
              <ul className="mt-1 list-disc pl-5">
                {chosen.documents.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </div>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input name="terms" type="checkbox" required className="mt-1 h-4 w-4 accent-emerald-600" />
            <span>
              {t("J'accepte les")}{" "}
              <Link href="/conditions-livreurs" target="_blank" className="font-semibold text-emerald-700 underline">
                {t("conditions des livreurs")}
              </Link>{" "}
              {t("et la")}{" "}
              <Link href="/confidentialite" target="_blank" className="font-semibold text-emerald-700 underline">
                {t("politique de confidentialité")}
              </Link>
              .
            </span>
          </label>
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
          <button disabled={busy || !vehicles?.length} className={primary}>
            {busy ? t("Envoi du dossier…") : t("Envoyer mon dossier")}
          </button>
        </form>
      )}

      <p className="mt-auto pt-8 text-center text-sm text-stone-500">
        {t("Vous voulez faire du moto-taxi ?")}{" "}
        <Link href="/livreur/zed/inscription" className="font-semibold text-emerald-700">
          {t("Devenir conducteur Zed")}
        </Link>
      </p>
      <p className="pt-2 text-center text-sm text-stone-500">
        {t("Déjà un compte ?")}{" "}
        <Link href="/livreur/connexion" className="font-semibold text-emerald-700">
          {t("Se connecter")}
        </Link>
      </p>
    </div>
  );
}
