import { cookies } from "next/headers";
import { isLang, LANG_COOKIE, setEnglish, tFor, type Lang } from ".";
import { EN } from "./en";

// Côté serveur, le dictionnaire anglais est toujours là (pages, manifestes). Le téléphone ne le reçoit que par
// I18nProvider, et seulement en anglais.
setEnglish(EN);

export { translate } from ".";

// Dictionnaire à passer à I18nProvider : rien en français.
export const dictFor = (lang: Lang) => (lang === "en" ? EN : undefined);

// Langue choisie (cookie), pour les pages rendues côté serveur.
export async function getLang(): Promise<Lang> {
  const value = (await cookies()).get(LANG_COOKIE)?.value;
  return isLang(value) ? value : "fr";
}

export async function getT() {
  return tFor(await getLang());
}
