"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { button, ErrorNote, input, Tabs } from "@/components/panel/ui";
import { AuthCard, AuthHero } from "@/components/AuthHero";
import { getRestaurantRole, restaurantLogin, restaurantPinLogin } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";

// Espace commerce (restaurant ou boutique) : e-mail et mot de passe pour tous ; le gérant peut aussi entrer
// avec le numéro du commerce et son code PIN.
const MODE_KEY = "zedeka-restaurant-login-mode";

export default function RestaurantLoginPage() {
  const router = useRouter();
  // Téléphone et PIN par défaut (écran validé le 25/12) ; le dernier choix est gardé sur cet appareil (un caissier
  // qui entre par e-mail le retrouve).
  const [mode, setMode] = useState<"email" | "pin">("pin");
  useEffect(() => {
    if (localStorage.getItem(MODE_KEY) === "email") setMode("email");
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = useT();

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const field = (name: string) => String(f.get(name) ?? "");
    setBusy(true);
    try {
      localStorage.setItem(MODE_KEY, mode);
      if (mode === "pin") await restaurantPinLogin(field("phone"), field("pin"));
      else await restaurantLogin(field("email"), field("password"));
      router.replace(getRestaurantRole() === "CASHIER" ? "/restaurant/commandes" : getRestaurantRole() === "WAITER" ? "/restaurant/mes-tables" : "/restaurant");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    // Même modèle que les autres connexions : bandeau vert et carte (écran validé le 25/12).
    <div className="mx-auto max-w-sm overflow-hidden pb-8 sm:mt-6 sm:rounded-[28px]">
      <AuthHero space="Espace restaurant et commerce" title="Recevez vos commandes" />
      <AuthCard>
        <Tabs
          value={mode}
          onChange={(m) => {
            setMode(m);
            setError(null);
          }}
          tabs={[
            { value: "pin", label: "Téléphone et PIN" },
            { value: "email", label: "E-mail" },
          ]}
        />
        <form key={mode} onSubmit={submit} className="space-y-3">
          {mode === "pin" ? (
            <>
              <input name="phone" type="tel" required placeholder={t("Numéro du commerce")} autoComplete="tel" className={input} autoFocus />
              <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required placeholder={t("Code PIN (4 chiffres)")} autoComplete="current-password" className={input} />
            </>
          ) : (
            <>
              <input name="email" type="email" required placeholder={t("E-mail")} autoComplete="username" className={input} autoFocus />
              <input name="password" type="password" required placeholder={t("Mot de passe")} autoComplete="current-password" className={input} />
            </>
          )}
          <ErrorNote message={error} />
          <button disabled={busy} className={`${button} w-full`}>
            {busy ? t("Connexion…") : t("Se connecter")}
          </button>
        </form>
        {mode === "pin" ? (
          <p className="mt-3 text-xs text-stone-500">{t("Réservé au gérant. PIN oublié : connectez-vous avec l'e-mail, ou demandez un nouveau PIN à l'équipe Zedeka.")}</p>
        ) : (
          <Link href="/restaurant/mot-de-passe" className="mt-3 flex min-h-11 items-center justify-center text-sm text-emerald-700 underline">
            {t("Mot de passe oublié ?")}
          </Link>
        )}
      </AuthCard>
      {/* Pas encore partenaire : demande par WhatsApp au numéro Zedeka, mot clé PARTENAIRE (suivi de la provenance). */}
      <div className="mx-4 mt-4 rounded-[16px] bg-surface p-4 text-center ring-1 ring-stone-200">
        <p className="font-semibold">{t("Pas encore partenaire Zedeka ?")}</p>
        <p className="mt-1 text-sm text-stone-600">{t("Écrivez-nous sur WhatsApp, l'équipe vous rappelle et crée votre accès.")}</p>
        <a
          href="https://wa.me/22878278744?text=PARTENAIRE"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 flex min-h-11 w-full items-center justify-center rounded-xl border-2 border-[#1fa855] px-4 font-semibold text-[#1a8f48]"
        >
          {t("Devenir restaurant partenaire")}
        </a>
      </div>
    </div>
  );
}
