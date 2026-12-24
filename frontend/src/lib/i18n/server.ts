import "server-only";
import { cookies } from "next/headers";
import { isLang, LANG_COOKIE, setEnglish, tFor, type Lang } from ".";
import { EN } from "./en";

// Côté serveur, le dictionnaire anglais est toujours là (pages, manifestes). Il n'est jamais envoyé au téléphone
// avec les pages : le navigateur le charge à part (client.tsx), seulement en anglais.
setEnglish(EN);

export { translate } from ".";

// Langue choisie (cookie), pour les pages rendues côté serveur.
export async function getLang(): Promise<Lang> {
  const value = (await cookies()).get(LANG_COOKIE)?.value;
  return isLang(value) ? value : "fr";
}

export async function getT() {
  return tFor(await getLang());
}
