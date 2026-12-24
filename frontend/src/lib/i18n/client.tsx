"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { dateLocale, LANG_COOKIE, setEnglish, tFor, type Lang, type T } from ".";

type Ctx = { lang: Lang; setLang: (lang: Lang) => void; t: T; locale: string };

const I18n = createContext<Ctx>({ lang: "fr", setLang: () => {}, t: tFor("fr"), locale: dateLocale("fr") });

// La langue vient du cookie, lu par la mise en page racine : la page arrive déjà dans la bonne langue.
// `dict` : le dictionnaire anglais, donné par le serveur seulement quand la langue est l'anglais. Il est posé avant
// le rendu des enfants, donc la page s'affiche (et s'hydrate) déjà en anglais.
export function I18nProvider({ lang: initial, dict, children }: { lang: Lang; dict?: Record<string, string>; children: React.ReactNode }) {
  if (dict) setEnglish(dict);
  const [lang, setState] = useState<Lang>(initial);
  const router = useRouter();
  const setLang = useCallback(
    (next: Lang) => {
      // Un an, pour tout le site : l'API lit aussi ce cookie pour ses messages.
      document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.lang = next;
      setState(next);
      // Pages rendues côté serveur : à refaire dans la nouvelle langue. Passage à l'anglais : le dictionnaire arrive
      // avec ce rafraîchissement ; d'ici là, les textes restent en français.
      router.refresh();
    },
    [router],
  );
  const value = useMemo(() => ({ lang, setLang, t: tFor(lang), locale: dateLocale(lang) }), [lang, setLang]);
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
