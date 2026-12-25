import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t("Hors ligne")} – Zedeka` };
}

// Page gardée par le service worker : icône sobre au lieu de l'emoji, dans le cadre de l'appli,
// avec ce qui marche encore hors ligne et le numéro officiel (écran validé le 25/12).
export default async function Offline() {
  const t = await getT();
  return (
    <div className="mx-auto max-w-sm space-y-4 px-4 py-14 text-center">
      <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-stone-200/70 text-stone-600" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-9 w-9">
          <path d="M5 12.55a11 11 0 0 1 14 0" />
          <path d="M1.4 9a16 16 0 0 1 21.2 0" />
          <path d="M8.5 16.4a6 6 0 0 1 7 0" />
          <path d="M12 20h.01" />
        </svg>
      </span>
      <h1 className="text-xl font-bold">{t("Pas de connexion")}</h1>
      <p className="text-[15px] text-stone-600">{t("Vérifiez les données mobiles ou le Wi-Fi. Votre panier est gardé sur ce téléphone.")}</p>
      <a href="/app" className="block rounded-xl bg-emerald-600 px-4 py-3.5 font-semibold text-white">
        {t("Réessayer")}
      </a>
      <div className="rounded-[16px] bg-surface p-4 text-left text-[14px] ring-1 ring-stone-200">
        <p className="font-semibold">{t("Vous pouvez quand même :")}</p>
        <ul className="mt-2 space-y-1.5 text-stone-700">
          <li>
            <a href="/app/commandes" className="text-emerald-700 underline">
              {t("voir vos commandes déjà ouvertes")}
            </a>
          </li>
          <li>
            {t("appeler Zedeka :")}{" "}
            <a href="tel:+22878278744" className="font-semibold text-emerald-700">
              +228 78 27 87 44
            </a>
          </li>
        </ul>
      </div>
    </div>
  );
}
