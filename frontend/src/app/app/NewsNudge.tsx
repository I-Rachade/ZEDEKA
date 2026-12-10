"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/client";

// Attirer l'œil vers l'onglet Nouveautés (vidéos des nouveaux produits) :
// - à chaque ouverture de l'appli, tant que le client n'a pas ouvert Nouveautés, un point rouge et une icône qui
//   sautille (anim-nudge) ;
// - à chaque ouverture de l'appli (une fois par session, sessionStorage), une bulle au-dessus de l'onglet, 5 s
//   après l'arrivée, qui s'efface seule après 8 s ou au toucher.
// Rien sur la page Nouveautés elle-même. Les animations s'arrêtent si l'appareil demande moins d'animations.

const SEEN_KEY = "zedeka.news.seen";
const NUDGE_KEY = "zedeka.news.nudge";
const NUDGE_AFTER_MS = 5000;
const NUDGE_FOR_MS = 8000;

const store = (session: boolean) => (session ? sessionStorage : localStorage);
const read = (key: string, session = false) => {
  try {
    return Number(store(session).getItem(key)) || 0;
  } catch {
    return 0;
  }
};
const write = (key: string, session = false) => {
  try {
    store(session).setItem(key, String(Date.now()));
  } catch {
    // Stockage interdit : la bulle reviendra à la prochaine visite, sans gêne.
  }
};

export const NEWS_HREF = "/app/nouveautes";

export function useNewsNudge(pathname: string) {
  const onNews = pathname.startsWith(NEWS_HREF);
  const [fresh, setFresh] = useState(false);
  const [bubble, setBubble] = useState(false);

  useEffect(() => {
    if (onNews) {
      write(SEEN_KEY, true);
      setFresh(false);
      setBubble(false);
      return;
    }
    setFresh(!read(SEEN_KEY, true));
    // Pas de bulle pour les navigateurs pilotés (tests automatiques) : elle cacherait des boutons.
    // Déjà montrée depuis l'ouverture de l'appli : pas une deuxième fois en changeant de page.
    if (navigator.webdriver || read(NUDGE_KEY, true)) return;
    const show = setTimeout(() => {
      write(NUDGE_KEY, true);
      setBubble(true);
    }, NUDGE_AFTER_MS);
    return () => clearTimeout(show);
  }, [onNews]);

  useEffect(() => {
    if (!bubble) return;
    const hide = setTimeout(() => setBubble(false), NUDGE_FOR_MS);
    return () => clearTimeout(hide);
  }, [bubble]);

  return { fresh: fresh && !onNews, bubble: bubble && !onNews, close: () => setBubble(false) };
}

// Bulle posée au-dessus de l'onglet Nouveautés (dans son <li>), assez haut pour laisser libre le bouton Services.
export function NewsBubble({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Link
      href={NEWS_HREF}
      onClick={onClose}
      className="anim-float absolute bottom-full left-1 z-50 mb-8 flex w-[220px] items-center gap-2 rounded-2xl bg-ink-deep px-3.5 py-2.5 text-left text-[13px] font-semibold leading-snug text-white shadow-[0_10px_30px_rgb(0_0_0/0.3)]"
    >
      <span aria-hidden="true" className="text-[20px]">🎬</span>
      <span>
        {t("Découvrez les nouveautés en vidéo")}
        <span className="text-sun"> →</span>
      </span>
      <span aria-hidden="true" className="absolute -bottom-1.5 left-8 h-3 w-3 rotate-45 bg-ink-deep" />
    </Link>
  );
}
