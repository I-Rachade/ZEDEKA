"use client";

import { useCallback, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useRealtime } from "@/lib/realtime";
import { pageTemplate } from "./WebVitals";

// Écran technique : deux signaux discrets envoyés par chaque appli, sans compte ni numéro.
// - Présence : une connexion temps réel « presence:<appli> » par onglet ouvert, pour compter les utilisateurs en ligne
//   du site client (les autres applis sont comptées par compte connecté, backend/src/live.ts), et l'appareil compté une fois par jour (identifiant tiré au hasard, gardé sur l'appareil ; le serveur n'en garde
//   qu'une empreinte).
// - Plantages d'écran : les erreurs JavaScript non rattrapées (page, message), au plus 5 par page ouverte.

type App = "client" | "livreur" | "restaurant" | "marchand" | "admin";

export function appOf(path: string): App | null {
  if (path.startsWith("/ecran")) return null; // écrans muraux : pas des utilisateurs
  if (path.startsWith("/livreur")) return "livreur";
  if (path.startsWith("/restaurant")) return "restaurant";
  if (path.startsWith("/marchand")) return "marchand";
  // Équipe : back-office, onglet Bureau de l'appli Équipe et fiche des agents de terrain.
  if (/^\/(admin|equipe|terrain)(\/|$)/.test(path)) return "admin";
  return "client";
}

// Borne de commande : un appareil du restaurant allumé en continu, pas un client en ligne.
const presenceOf = (path: string) => (/^\/borne(\/|$)/.test(path) ? null : appOf(path));

const DEVICE_KEY = "zedeka-device";
function deviceId(): string {
  try {
    let id = window.localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      window.localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
}

const MAX_REPORTS = 5;
let reported = 0;
const sent = new Set<string>();

function report(app: App, message: string) {
  if (reported >= MAX_REPORTS) return;
  const page = pageTemplate(window.location.pathname);
  const key = `${page}|${message}`;
  if (sent.has(key)) return;
  sent.add(key);
  reported++;
  try {
    const body = JSON.stringify([{ app, page, message: message.slice(0, 500) }]);
    if (!navigator.sendBeacon?.("/api/client-errors", body)) void fetch("/api/client-errors", { method: "POST", body, keepalive: true }).catch(() => {});
  } catch {
    // Signalement perdu : sans importance.
  }
}

// Plantage rattrapé par une page d'erreur (app/error.tsx) : le navigateur ne le signale plus de lui-même.
// En ligne, le message d'une erreur du serveur est masqué : seul « digest » permet de la retrouver dans ses journaux.
export function reportCrash(error: Error & { digest?: string }) {
  const app = appOf(window.location.pathname);
  if (app) report(app, `${error.name}: ${error.message}${error.digest ? ` (digest ${error.digest})` : ""}`);
}

export default function TechSignals() {
  const pathname = usePathname() ?? "/";
  const app = appOf(pathname);
  const presence = presenceOf(pathname);

  const ticket = useCallback(async () => {
    if (!presence) return null;
    const d = deviceId();
    const res = await fetch(`/api/presence?app=${presence}${d ? `&d=${d}` : ""}`, { cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { ticket?: string }).ticket ?? null;
  }, [presence]);
  useRealtime(presence ? ticket : null, presence);

  useEffect(() => {
    if (!app) return;
    const onError = (e: ErrorEvent) => {
      // Erreurs de scripts d'autres sites (« Script error. ») : rien d'utile.
      if (!e.message || e.message === "Script error.") return;
      report(app, e.error instanceof Error ? `${e.error.name}: ${e.error.message}` : e.message);
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason;
      // Réseau coupé ou requête annulée : courant sur mobile, ce n'est pas un plantage.
      if (r instanceof Error && (r.name === "AbortError" || /Failed to fetch|NetworkError|Load failed/i.test(r.message))) return;
      report(app, r instanceof Error ? `${r.name}: ${r.message}` : `Promesse rejetée : ${String(r).slice(0, 200)}`);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [app]);

  return null;
}
