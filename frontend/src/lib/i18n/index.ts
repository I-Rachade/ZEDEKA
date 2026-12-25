// Deux langues : le français (par défaut, Togo) et l'anglais. Le texte français sert de clé : t("Ajouter")
// renvoie « Add » en anglais. Une phrase absente du dictionnaire reste en français (voir scripts/check-i18n.mjs).

export type Lang = "fr" | "en";
export const LANGS: Lang[] = ["fr", "en"];
export const LANG_COOKIE = "lang";

export type Vars = Record<string, string | number>;
export type T = (fr: string, vars?: Vars) => string;

export const isLang = (v: unknown): v is Lang => v === "fr" || v === "en";

// Dictionnaire anglais (environ 130 Ko compressés) : il n'est pas dans le JavaScript des pages.
// État global du module, partagé par tout le processus :
// - serveur : server.ts le pose une fois, à son import. Il est le même pour toutes les requêtes et ne dépend pas du
//   visiteur (la langue est toujours passée à translate) : rien ne passe d'une requête à l'autre ;
// - navigateur : client.tsx le charge comme un fichier à part (import dynamique, gardé en cache), seulement quand la
//   langue est l'anglais. Les clients en français, presque tous, ne le téléchargent jamais.
// Mot absent ou dictionnaire pas encore là : français.
let EN: Record<string, string> = {};
let english = false;

export function setEnglish(dict: Record<string, string>) {
  EN = dict;
  english = true;
}

export const hasEnglish = () => english;

// Vrais pluriels : « {n} article(s) » devient « 1 article » ou « 3 articles ». Chaque « (s) » (ou « (es) » en
// anglais) suit le nombre le plus proche écrit avant lui dans la phrase ({n}, {m}…), sinon le premier après.
// Français : singulier pour 0 et 1 ; anglais : singulier pour 1 seulement.
const PLURAL_MARK = /\{(\w+)\}|\((s|es)\)/g;
export function resolvePlurals(lang: Lang, text: string, vars: Vars): string {
  if (!text.includes("(s)") && !text.includes("(es)")) return text;
  const numberAt: { at: number; n: number }[] = [];
  for (const m of text.matchAll(PLURAL_MARK)) {
    if (m[1] && typeof vars[m[1]] === "number") numberAt.push({ at: m.index!, n: vars[m[1]] as number });
  }
  if (!numberAt.length) return text;
  const many = (n: number) => (lang === "en" ? Math.abs(n) !== 1 : Math.abs(n) >= 2);
  return text.replace(/\((s|es)\)/g, (mark, suffix: string, at: number) => {
    const before = numberAt.filter((x) => x.at < at).pop();
    const ref = before ?? numberAt.find((x) => x.at > at);
    return ref ? (many(ref.n) ? suffix : "") : mark;
  });
}

export function translate(lang: Lang, fr: string, vars?: Vars): string {
  const text = lang === "en" ? (EN[fr] ?? fr) : fr;
  return vars ? resolvePlurals(lang, text, vars).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

export const tFor = (lang: Lang): T => (fr, vars) => translate(lang, fr, vars);

// Dates et heures : format de la langue choisie.
export const dateLocale = (lang: Lang) => (lang === "en" ? "en-GB" : "fr-FR");

// Langue de la page en cours, pour les messages produits hors des composants (bibliothèques, gestionnaires).
export function currentLang(): Lang {
  if (typeof document === "undefined") return "fr";
  return document.documentElement.lang === "en" ? "en" : "fr";
}

export const tr: T = (fr, vars) => translate(currentLang(), fr, vars);
