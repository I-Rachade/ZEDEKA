"use client";

import { useEffect, useState } from "react";

// Écrans muraux (écran du bureau, écran technique) : rien ne doit permettre d'en sortir vers le site.
// - Plein écran demandé au premier toucher, clic ou touche (les navigateurs l'exigent), et redemandé après une sortie.
// - Retour arrière neutralisé, menu du clic droit et glisser-déposer coupés.
// Le verrou complet (bouton Accueil, barre du navigateur) dépend de l'appareil : mode kiosque, voir ecran-bureau/README.md.
export function useKioskLock() {
  useEffect(() => {
    const enter = () => {
      if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
      void document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    };
    const block = (e: Event) => e.preventDefault();
    const back = () => history.pushState(null, "", location.href);
    history.pushState(null, "", location.href);
    window.addEventListener("popstate", back);
    window.addEventListener("pointerdown", enter, true);
    window.addEventListener("keydown", enter, true);
    window.addEventListener("contextmenu", block);
    window.addEventListener("dragstart", block);
    return () => {
      window.removeEventListener("popstate", back);
      window.removeEventListener("pointerdown", enter, true);
      window.removeEventListener("keydown", enter, true);
      window.removeEventListener("contextmenu", block);
      window.removeEventListener("dragstart", block);
    };
  }, []);
}

const BASE_W = 1920;
const BASE_H = 1080;

// Scène de l'écran technique : dessinée pour 1920 de large puis mise à l'échelle pour remplir tout l'écran, quel que
// soit son format (16/9, 4/3, presque carré). Les tailles utilisent --vw (1/100 de 1920 px) et --vh (1/100 de la
// hauteur de la scène). Une télé ou un navigateur qui impose une taille de texte minimale ne casse plus la mise en page
// (photo du 31 décembre 2026 : libellés coupés, signes vitaux qui débordaient sur le bilan).
export function Stage({ children }: { children: React.ReactNode }) {
  const [size, setSize] = useState<{ w: number; h: number; scale: number } | null>(null);
  useEffect(() => {
    const fit = () => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const w = W / H > BASE_W / BASE_H ? (BASE_H * W) / H : BASE_W;
      setSize({ w, h: (w * H) / W, scale: W / w });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <div className="wall-screen fixed inset-0 select-none overflow-hidden bg-stone-950">
      {size && (
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ width: size.w, height: size.h, transform: `scale(${size.scale})`, "--vw": `${BASE_W / 100}px`, "--vh": `${size.h / 100}px` } as React.CSSProperties}
        >
          {children}
        </div>
      )}
    </div>
  );
}
