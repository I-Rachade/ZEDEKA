"use client";

import { useEffect, useRef } from "react";
import { onForegroundNotification } from "@/lib/native";
import { serviceWorkers } from "@/lib/sw";

// Événement envoyé dans la page quand une notification vient d'arriver (centre de notifications de l'admin).
export const LIVE_EVENT = "zedeka-live";

// Connexions temps réel ouvertes dans la page (lib/realtime.ts). Tant qu'il y en a une, le serveur prévient de chaque
// changement : les relectures régulières ralentissent (une par minute au plus). Dès qu'elle tombe, elles reprennent
// leur rythme rapide.
let openSockets = 0;
export const realtimeOpened = () => void (openSockets += 1);
export const realtimeClosed = () => void (openSockets = Math.max(0, openSockets - 1));
export const isRealtimeUp = () => openSockets > 0;
export const REALTIME_FALLBACK_MS = 60_000;

// Minuterie de relecture : toutes les `fastMs` sans temps réel, toutes les `slowMs` avec. Renvoie l'arrêt.
export function adaptiveInterval(fn: () => void, fastMs: number, slowMs = REALTIME_FALLBACK_MS): () => void {
  let last = Date.now();
  const timer = window.setInterval(() => {
    if (isRealtimeUp() && Date.now() - last + 50 < Math.max(fastMs, slowMs)) return;
    last = Date.now();
    fn();
  }, fastMs);
  return () => window.clearInterval(timer);
}

// Mises à jour « en direct » d'un écran de suivi, sans attendre le prochain tour de rafraîchissement :
// - une notification reçue alors que l'application est ouverte (Firebase dans les applications, Web Push via le
//   service worker dans le navigateur) déclenche aussitôt une relecture ;
// - une notification de l'équipe arrivée dans le centre de notifications de l'admin aussi (LIVE_EVENT) ;
// - le retour sur l'écran (onglet, application remise au premier plan, réseau revenu) aussi ;
// - et, entre les deux, une relecture légère toutes les `every` ms tant que l'écran est visible (une par minute
//   quand le temps réel est ouvert).
export function useLiveRefresh(check: () => void, { every = 4000, enabled = true }: { every?: number; enabled?: boolean } = {}) {
  const ref = useRef(check);
  ref.current = check;

  useEffect(() => {
    if (!enabled) return;
    // Au retour sur l'appli, « visibilitychange », « focus » et parfois « online » arrivent ensemble :
    // une seule relecture pour eux tous (pas deux ou trois appels identiques à l'API).
    let last = 0;
    const run = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last < 1500) return;
      last = now;
      ref.current();
    };
    // Relecture de secours : rythme `every` sans temps réel, une par minute avec (le serveur signale les changements).
    const stopTimer = adaptiveInterval(run, every);
    const onVisible = () => run();
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== "zedeka-push") return;
      last = Date.now();
      ref.current();
    };
    const onLive = () => {
      last = Date.now();
      ref.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(LIVE_EVENT, onLive);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);
    const sw = serviceWorkers();
    sw?.addEventListener("message", onMessage);
    const stopNative = onForegroundNotification(() => {
      last = Date.now();
      ref.current();
    });
    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(LIVE_EVENT, onLive);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
      sw?.removeEventListener("message", onMessage);
      stopNative();
    };
  }, [every, enabled]);
}
