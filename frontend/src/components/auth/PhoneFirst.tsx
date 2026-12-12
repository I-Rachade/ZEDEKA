"use client";

import { useState } from "react";
import { LogoMark } from "@/components/Logo";
import PinField from "@/components/PinField";
import { Icon } from "@/components/panel/icons";
import { input, primary } from "@/app/app/ui";
import { LanguageSwitch, useT } from "@/lib/i18n/client";

// Connexion commune aux applis client, marchand, livreur et commerce (pas l'admin) :
// étape 1, le numéro seul ; étape 2, le code PIN (ou le mot de passe pour l'e-mail d'un commerce).
// Le serveur ne dit jamais si un numéro a un compte : l'étape 2 s'affiche pour tous, avec le lien
// « Créer mon compte » (client, marchand) ou « Écrire à Zedeka » (livreur, commerce) en dessous.

export type Via = "phone" | "email";
export type Ident = { via: Via; id: string };

export const prettyPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, "").replace(/^228(?=\d{8}$)/, "");
  return /^\d{8}$/.test(digits) ? digits.replace(/(\d{2})(?=\d)/g, "$1 ") : phone;
};
const shown = (ident: Ident) => (ident.via === "phone" ? `+228 ${prettyPhone(ident.id)}` : ident.id);

// Logo (ou flèche retour) à gauche, langue à droite.
export function AuthTop({ onBack }: { onBack?: () => void }) {
  const t = useT();
  return (
    <div className="flex items-center justify-between">
      {onBack ? (
        <button type="button" onClick={onBack} aria-label={t("Retour")} className="hit -ml-2 grid h-11 w-11 place-items-center text-emerald-700">
          <Icon name="back" className="h-6 w-6" />
        </button>
      ) : (
        <LogoMark className="h-11 w-11" />
      )}
      <LanguageSwitch />
    </div>
  );
}

// Badge de l'appli (LIVREUR, COMMERCE…) ; rien pour l'appli client.
function Tag({ label }: { label?: string }) {
  return label ? <span className="inline-block rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-amber-800">{label}</span> : null;
}

export function TogoFlag() {
  return (
    <svg viewBox="0 0 30 20" className="h-[15px] w-[22px] rounded-[3px] shadow-[0_0_0_0.5px_rgb(0_0_0/0.15)]" aria-hidden="true">
      <rect width="30" height="20" fill="#006a4e" />
      <rect y="4" width="30" height="4" fill="#ffce00" />
      <rect y="12" width="30" height="4" fill="#ffce00" />
      <rect width="12" height="12" fill="#d21034" />
      <path d="M6 2.2l1 3h3.1l-2.5 1.8 1 3L6 8.2 3.4 10l1-3L1.9 5.2H5z" fill="#fff" />
    </svg>
  );
}

// Champ du numéro (Togo seulement pour l'instant : l'indicatif est affiché, pas à choisir).
export function PhoneNumberField({ defaultValue, autoFocus, onDigits }: { defaultValue?: string; autoFocus?: boolean; onDigits?: (n: number) => void }) {
  const t = useT();
  return (
    <div className="flex items-stretch gap-2">
      <span className="flex items-center gap-2 rounded-xl bg-stone-100 px-3 text-[17px] font-semibold">
        <TogoFlag />
        +228
      </span>
      <input
        key="phone"
        name="id"
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        required
        defaultValue={defaultValue ? prettyPhone(defaultValue) : undefined}
        onChange={(e) => onDigits?.(e.target.value.replace(/\D/g, "").length)}
        placeholder="90 12 34 56"
        aria-label={t("Numéro de téléphone")}
        className={`${input} text-[19px] font-semibold tracking-wide placeholder:font-normal`}
        autoFocus={autoFocus}
      />
    </div>
  );
}

// Étape 1 : le numéro seul. « Utiliser mon e-mail » remplace le champ par l'adresse e-mail.
export function NumberStep({
  tag,
  app,
  sub,
  initial,
  error,
  onContinue,
  footer,
}: {
  tag?: string;
  app: string;
  sub: string;
  initial?: Ident;
  error?: string | null;
  onContinue: (ident: Ident) => void;
  footer?: React.ReactNode;
}) {
  const t = useT();
  const [via, setVia] = useState<Via>(initial?.via ?? "phone");
  const [digits, setDigits] = useState(initial?.via === "phone" ? initial.id.replace(/\D/g, "").length : 0);
  const ready = via === "email" || digits >= 8;
  return (
    <div className="flex min-h-[100dvh] flex-col px-5 pb-6 pt-[max(1.25rem,env(safe-area-inset-top))]">
      <AuthTop />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const id = String(new FormData(e.currentTarget).get("id") ?? "").trim();
          if (id) onContinue({ via, id });
        }}
        className="mt-7 space-y-4"
      >
        <Tag label={tag} />
        <div>
          <h1 className="font-display text-[26px] font-bold leading-tight">{via === "phone" ? t("Votre numéro de téléphone") : t("Votre adresse e-mail")}</h1>
          <p className="mt-1 text-[15px] text-stone-600">
            {app} · {sub}
          </p>
        </div>
        {via === "phone" ? (
          <PhoneNumberField defaultValue={initial?.via === "phone" ? initial.id : undefined} autoFocus onDigits={setDigits} />
        ) : (
          <input key="email" name="id" type="email" required autoComplete="email" defaultValue={initial?.via === "email" ? initial.id : undefined} placeholder="nom@exemple.com" aria-label={t("Adresse e-mail")} className={`${input} text-[17px]`} autoFocus />
        )}
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={!ready} className={primary}>
          {t("Continuer")}
        </button>
        <button type="button" onClick={() => setVia(via === "phone" ? "email" : "phone")} className="hit min-h-11 w-full text-center text-[15px] font-semibold text-emerald-700">
          {via === "phone" ? t("Utiliser mon e-mail") : t("Utiliser mon numéro")}
        </button>
      </form>
      {footer && <div className="mt-auto space-y-3 pt-10">{footer}</div>}
    </div>
  );
}

// Rappel du numéro (ou de l'e-mail) saisi, avec « Changer ».
export function WhoRow({ ident, onChange, note }: { ident: Ident; onChange: () => void; note?: string }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface p-3 ring-1 ring-stone-200">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-600/10 text-emerald-700">
        <Icon name={ident.via === "phone" ? "phone" : "mail"} className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{shown(ident)}</span>
        {note && <span className="block text-[13px] text-stone-500">{note}</span>}
      </span>
      <button type="button" onClick={onChange} className="hit px-1 text-[15px] font-semibold text-emerald-700">
        {t("Changer")}
      </button>
    </div>
  );
}

// Étape 2 : le code PIN, envoyé tout seul au 4e chiffre. Le PIN est vidé après une erreur.
export function PinStep({
  ident,
  busy,
  error,
  attempt,
  onBack,
  onSubmit,
  onForgot,
  footer,
}: {
  ident: Ident;
  busy: boolean;
  error?: React.ReactNode;
  attempt: number;
  onBack: () => void;
  onSubmit: (pin: string) => void;
  onForgot?: () => void;
  footer?: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="flex min-h-[100dvh] flex-col px-5 pb-6 pt-[max(1.25rem,env(safe-area-inset-top))]">
      <AuthTop onBack={onBack} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          const pin = String(new FormData(e.currentTarget).get("pin") ?? "");
          if (/^\d{4}$/.test(pin)) onSubmit(pin);
        }}
        className="mt-5 space-y-5"
      >
        <h1 className="font-display text-[26px] font-bold leading-tight">{t("Bon retour")}</h1>
        <WhoRow ident={ident} onChange={onBack} />
        <PinField key={attempt} name="pin" label={t("Votre code PIN")} hint={t("4 chiffres")} autoFocus autoSubmit />
        {error && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</div>}
        <button disabled={busy} className={primary}>
          {busy ? t("Connexion…") : t("Se connecter")}
        </button>
        {onForgot && (
          <button type="button" onClick={onForgot} className="hit min-h-11 w-full text-center text-[15px] font-semibold text-emerald-700">
            {t("Code PIN oublié ?")}
          </button>
        )}
      </form>
      {footer && <div className="mt-auto space-y-3 pt-10">{footer}</div>}
    </div>
  );
}

// Lien vers l'équipe sur WhatsApp, pour les comptes livreur et commerce créés par Zedeka.
export function TeamWhatsApp({ text, label, note }: { text: string; label: string; note: string }) {
  return (
    <>
      <a
        href={`https://wa.me/22878278744?text=${encodeURIComponent(text)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-12 w-full items-center justify-center rounded-2xl border-2 border-emerald-700 px-4 font-semibold text-emerald-700"
      >
        {label}
      </a>
      <p className="text-center text-[13px] text-stone-500">{note}</p>
    </>
  );
}
