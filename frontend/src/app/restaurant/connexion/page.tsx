"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { input, primary } from "@/app/app/ui";
import { AuthTop, NumberStep, PinStep, TeamWhatsApp, WhoRow, type Ident } from "@/components/auth/PhoneFirst";
import { getRestaurantRole, restaurantLogin, restaurantPinLogin } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";

// Espace commerce (restaurant ou boutique), même parcours que les autres applis : le numéro du commerce seul,
// puis le code PIN du gérant. « Utiliser mon e-mail » garde l'accès e-mail et mot de passe (caissiers, équipe).
export default function RestaurantLoginPage() {
  const router = useRouter();
  const [ident, setIdent] = useState<Ident | null>(null);
  const [step, setStep] = useState<"number" | "secret">("number");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const t = useT();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.replace(getRestaurantRole() === "CASHIER" ? "/restaurant/commandes" : "/restaurant");
    } catch (err) {
      setError((err as Error).message);
      setAttempt((a) => a + 1);
    } finally {
      setBusy(false);
    }
  }

  // Pas encore partenaire : demande par WhatsApp au numéro Zedeka, mot clé PARTENAIRE (suivi de la provenance).
  const footer = (
    <>
      <p className="text-center text-[15px] text-stone-600">{t("Pas encore partenaire Zedeka ?")}</p>
      <TeamWhatsApp text="PARTENAIRE" label={t("Devenir restaurant partenaire")} note={t("Écrivez-nous sur WhatsApp, l'équipe vous rappelle et crée votre accès.")} />
    </>
  );
  const back = () => {
    setError(null);
    setStep("number");
  };

  if (step === "number" || !ident)
    return (
      <NumberStep
        tag={t("Commerce")}
        app={t("Zedeka Commerce")}
        sub={t("Vos commandes, votre carte, vos horaires")}
        initial={ident ?? undefined}
        onContinue={(next) => {
          setIdent(next);
          setError(null);
          setStep("secret");
        }}
        footer={footer}
      />
    );

  if (ident.via === "phone")
    return (
      <PinStep
        ident={ident}
        busy={busy}
        error={error}
        attempt={attempt}
        onBack={back}
        onSubmit={(pin) => run(async () => void (await restaurantPinLogin(ident.id, pin)))}
        footer={<p className="text-center text-[13px] text-stone-500">{t("Code PIN du gérant. Oublié : utilisez l'e-mail, ou demandez un nouveau PIN à l'équipe Zedeka.")}</p>}
      />
    );

  // E-mail : mot de passe du compte (gérant ou membre de l'équipe).
  return (
    <div className="flex min-h-[100dvh] flex-col px-5 pb-6 pt-[max(1.25rem,env(safe-area-inset-top))]">
      <AuthTop onBack={back} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const password = String(new FormData(e.currentTarget).get("password") ?? "");
          run(async () => void (await restaurantLogin(ident.id, password)));
        }}
        className="mt-5 space-y-5"
      >
        <h1 className="font-display text-[26px] font-bold leading-tight">{t("Bon retour")}</h1>
        <WhoRow ident={ident} onChange={back} />
        <input type="email" name="email" value={ident.id} readOnly hidden autoComplete="username" />
        <input name="password" type="password" required placeholder={t("Mot de passe")} aria-label={t("Mot de passe")} autoComplete="current-password" className={`${input} text-[17px]`} autoFocus />
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={busy} className={primary}>
          {busy ? t("Connexion…") : t("Se connecter")}
        </button>
        <Link href="/restaurant/mot-de-passe" className="hit flex min-h-11 items-center justify-center text-[15px] font-semibold text-emerald-700">
          {t("Mot de passe oublié ?")}
        </Link>
      </form>
    </div>
  );
}
