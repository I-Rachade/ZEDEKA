"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import PinField from "@/components/PinField";
import { Icon } from "@/components/panel/icons";
import { input as appInput, primary } from "@/app/app/ui";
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
  const [help, setHelp] = useState(false);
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

  const choose = (m: "email" | "pin") => {
    setMode(m);
    setError(null);
    setHelp(false);
  };

  return (
    // Même modèle que les connexions client et livreur (refonte du 02/01) : bandeau vert plein écran, carte qui le
    // chevauche, choix Téléphone / E-mail en segments, +228 devant le numéro et code PIN en 4 cases.
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-surface pb-8 sm:min-h-0 sm:pt-6">
      <AuthHero space="Espace restaurant et commerce" title="Recevez vos commandes" />
      <AuthCard>
        <div role="group" aria-label={t("Mode de connexion")} className="grid grid-cols-2 rounded-[14px] bg-stone-100 p-1 text-[14px] font-semibold">
          {(
            [
              ["pin", t("Téléphone et PIN")],
              ["email", t("E-mail")],
            ] as ["pin" | "email", string][]
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => choose(m)}
              className={`min-h-11 rounded-[10px] transition ${mode === m ? "bg-surface text-ink-deep shadow-sm" : "text-stone-500"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <form key={mode} onSubmit={submit} className="mt-4 space-y-4">
          {mode === "pin" ? (
            <>
              <label className="block">
                <span className="mb-2 block text-[13px] font-medium text-stone-600">{t("Numéro du commerce")}</span>
                <span className="flex items-stretch gap-2">
                  <span className="grid shrink-0 place-items-center whitespace-nowrap rounded-xl bg-stone-100 px-3 font-semibold">+228</span>
                  <input name="phone" type="tel" inputMode="tel" required placeholder="90 12 34 56" autoComplete="tel-national" className={appInput} autoFocus />
                </span>
              </label>
              <PinField name="pin" label={t("Code PIN")} hint={t("4 chiffres")} />
            </>
          ) : (
            <>
              <label className="block">
                <span className="mb-2 block text-[13px] font-medium text-stone-600">{t("E-mail")}</span>
                <input name="email" type="email" required placeholder={t("E-mail")} autoComplete="username" className={appInput} autoFocus />
              </label>
              <label className="block">
                <span className="mb-2 block text-[13px] font-medium text-stone-600">{t("Mot de passe")}</span>
                <input name="password" type="password" required placeholder={t("Mot de passe")} autoComplete="current-password" className={appInput} />
              </label>
            </>
          )}
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <button disabled={busy} className={primary}>
            {busy ? t("Connexion…") : t("Se connecter")}
          </button>
        </form>
        <div className="mt-3 flex items-center justify-between gap-3 text-[14px]">
          {mode === "pin" ? (
            <button type="button" onClick={() => setHelp(!help)} aria-expanded={help} className="hit font-semibold text-emerald-700">
              {t("Code PIN oublié ?")}
            </button>
          ) : (
            <Link href="/restaurant/mot-de-passe" className="hit font-semibold text-emerald-700">
              {t("Mot de passe oublié ?")}
            </Link>
          )}
          <button type="button" onClick={() => choose(mode === "pin" ? "email" : "pin")} className="hit text-stone-500">
            {mode === "pin" ? t("Connexion par e-mail") : t("Connexion par téléphone")}
          </button>
        </div>
        <p className="mt-3 rounded-xl bg-stone-100 px-3 py-2.5 text-[13px] leading-snug text-stone-600">
          {mode === "pin" && help
            ? t("Réservé au gérant. PIN oublié : connectez-vous avec l'e-mail, ou demandez un nouveau PIN à l'équipe Zedeka.")
            : mode === "pin"
              ? t("Réservé au gérant du commerce.")
              : t("Pour le gérant et son équipe (caisse, serveurs).")}
        </p>
      </AuthCard>
      {/* Pas encore partenaire : demande par WhatsApp au numéro Zedeka, mot clé PARTENAIRE (suivi de la provenance). */}
      <a
        href="https://wa.me/22878278744?text=PARTENAIRE"
        target="_blank"
        rel="noopener noreferrer"
        className="mx-4 mt-4 flex items-center gap-3 rounded-[20px] bg-sun-soft p-4 transition active:scale-[0.99]"
      >
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sun text-ink-deep">
          <Icon name="store" className="h-6 w-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-ink-deep">{t("Devenir restaurant partenaire")}</span>
          <span className="block text-[13px] text-stone-700">{t("Écrivez-nous sur WhatsApp, l'équipe vous rappelle et crée votre accès.")}</span>
        </span>
        <Icon name="chevron" className="h-5 w-5 shrink-0 text-ink-deep" />
      </a>
    </div>
  );
}
