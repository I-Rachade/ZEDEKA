"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useContext, useMemo, useState } from "react";
import { dateLocale, hasEnglish, LANG_COOKIE, setEnglish, tFor, type Lang, type T } from ".";

type Ctx = { lang: Lang; setLang: (lang: Lang) => void; t: T; locale: string };

const I18n = createContext<Ctx>({ lang: "fr", setLang: () => {}, t: tFor("fr"), locale: dateLocale("fr") });

// Dictionnaire anglais : un fichier JavaScript à part (import dynamique), téléchargé une fois puis gardé en cache par le
// navigateur. Jamais dans le HTML ni renvoyé à chaque router.refresh() (suivi d'une commande : chaque minute).
// Échec (réseau) : false, les textes restent en français ; le prochain clic sur EN réessaie.
let loading: Promise<boolean> | null = null;
function loadEnglish(): Promise<boolean> {
  loading ??= import("./en").then(
    (m) => (setEnglish(m.EN), true),
    () => false,
  );
  return loading;
}

// La langue vient du cookie, lu par la mise en page racine : la page arrive déjà dans la bonne langue.
export function I18nProvider({ lang: initial, children }: { lang: Lang; children: React.ReactNode }) {
  const [lang, setState] = useState<Lang>(initial);
  // Page arrivée en anglais : le HTML l'est déjà (rendu serveur). L'hydratation attend le dictionnaire, sinon le
  // premier rendu du navigateur serait en français (textes qui changent, calculs faits avec le mauvais t).
  if (lang === "en" && !hasEnglish()) use(loadEnglish());
  const router = useRouter();
  const setLang = useCallback(
    (next: Lang) => {
      void (async () => {
        // Passage à l'anglais : dictionnaire chargé avant de changer de langue, jamais de français affiché entre-temps.
        if (next === "en" && !hasEnglish() && !(await loadEnglish())) loading = null;
        // Un an, pour tout le site : l'API lit aussi ce cookie pour ses messages.
        document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        document.documentElement.lang = next;
        setState(next);
        // Pages rendues côté serveur : à refaire dans la nouvelle langue.
        router.refresh();
      })();
    },
    [router],
  );
  // `english` dans les dépendances : t change d'identité quand le dictionnaire arrive, et les calculs faits avec
  // [t] (useMemo, useCallback) sont refaits en anglais.
  const english = lang === "en" && hasEnglish();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `english` : lu par tFor via le dictionnaire du module.
  const value = useMemo(() => ({ lang, setLang, t: tFor(lang), locale: dateLocale(lang) }), [lang, setLang, english]);
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}

export const useI18n = () => useContext(I18n);
export const useT = () => useContext(I18n).t;

// Sélecteur FR / EN, visible dans chaque en-tête.
export function LanguageSwitch({ className = "", dark = false }: { className?: string; dark?: boolean }) {
  const { lang, setLang } = useI18n();
  const base = dark ? "border-white/20 bg-white/10" : "border-stone-200 bg-surface";
  const on = dark ? "bg-surface text-stone-900" : "bg-emerald-600 text-white";
  const off = dark ? "text-white/70" : "text-stone-500";
  return (
    <span role="group" aria-label={lang === "en" ? "Language" : "Langue"} className={`inline-flex shrink-0 rounded-full border p-1 text-xs font-semibold ${base} ${className}`}>
      {(["fr", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={lang === l}
          title={l === "fr" ? "Français" : "English"}
          onClick={() => lang !== l && setLang(l)}
          className={`hit rounded-full px-3 py-1 uppercase ${lang === l ? on : off}`}
        >
          {l}
        </button>
      ))}
    </span>
  );
}
