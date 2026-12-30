"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { FIRST_ORDER_KEY, useStored, writeStored } from "@/lib/device";
import { bridgeReady, isNativeApp, nativePlatform, openNotificationTarget } from "@/lib/native";
import { useT } from "@/lib/i18n/client";
import { LAST_FRESH_KEY, fcfa } from "@/lib/api";
import { useApplyEco } from "@/lib/eco";
import { drop, isNetworkFailure, send, useOutbox } from "@/lib/outbox";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { serviceWorkers } from "@/lib/sw";

// Installation sur l'écran d'accueil et mode hors ligne, pour tout le site public et l'application.

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    markInstalled();
    notify();
  });
}

// Zedeka déjà posée sur l'écran d'accueil de cet appareil : retenu dans le navigateur, pour ne plus la proposer.
export const INSTALLED_KEY = "zedeka.installed";
export function markInstalled() {
  try {
    localStorage.setItem(INSTALLED_KEY, "true");
  } catch {
    // stockage indisponible : rien de retenu
  }
}

export const installEvent = () => deferred;

// Ouvre la fenêtre d'installation du navigateur (Android, Chrome, Edge). Renvoie false si le navigateur n'en propose pas.
export async function promptInstall(): Promise<"accepted" | "dismissed" | false> {
  const event = deferred;
  if (!event) return false;
  await event.prompt();
  const choice = await event.userChoice;
  deferred = null;
  if (choice.outcome === "accepted") markInstalled();
  notify();
  return choice.outcome;
}

export const subscribeInstall = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function subscribeOnline(l: () => void) {
  window.addEventListener("online", l);
  window.addEventListener("offline", l);
  return () => {
    window.removeEventListener("online", l);
    window.removeEventListener("offline", l);
  };
}

export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

// Dans les applications Android et iOS (mobile/), Zedeka est déjà installée.
export function standalone() {
  return (
    isNativeApp() ||
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const DISMISSED_KEY = "zedeka.installDismissed";

// Proposé après la première commande, tant que l'application n'est pas installée ni la proposition refusée.
export function InstallPrompt({ always = false }: { always?: boolean }) {
  const t = useT();
  const ordered = useStored<boolean>(FIRST_ORDER_KEY);
  const dismissed = useStored<boolean>(DISMISSED_KEY);
  const event = useSyncExternalStore(subscribeInstall, () => deferred, () => null);
  const mode = useSyncExternalStore(
    () => () => {},
    () => (standalone() ? "installed" : isIos() ? "ios" : "browser"),
    () => "installed",
  );

  if (always && mode === "installed") return <p className="text-sm text-emerald-700">{t("Installée sur cet appareil.")}</p>;
  if (always && mode === "browser" && !event) return <p className="text-sm text-stone-500">{t("Dans le menu du navigateur, choisissez « Installer l'application » ou « Ajouter à l'écran d'accueil ».")}</p>;
  if ((!always && (!ordered || dismissed)) || mode === "installed" || (mode === "browser" && !event)) return null;

  async function install() {
    if (!event) return;
    await event.prompt();
    const choice = await event.userChoice;
    deferred = null;
    notify();
    if (choice.outcome === "dismissed") writeStored(DISMISSED_KEY, true);
  }

  return (
    <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-600 text-lg font-bold text-white">Z</span>
      <div className="flex-1 space-y-2">
        <p className="font-semibold">{t("Ajouter Zedeka à l'écran d'accueil")}</p>
        {mode === "ios" ? (
          <p>{t("Touchez le bouton Partager de Safari, puis « Sur l'écran d'accueil ». Vous retrouverez vos commandes en un geste.")}</p>
        ) : (
          <p>{t("Ouvrez Zedeka comme une application, sans passer par le navigateur.")}</p>
        )}
        <div className="flex gap-2">
          {mode === "browser" && (
            <button onClick={install} className="rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white">
              {t("Ajouter")}
            </button>
          )}
          <button onClick={() => writeStored(DISMISSED_KEY, true)} className="rounded-lg px-3 py-2 text-emerald-800">
            {t("Plus tard")}
          </button>
        </div>
      </div>
    </div>
  );
}

const BRIDGE_RELOAD = "zedeka-bridge-reload";

export default function AppRuntime() {
  const online = useOnline();
  const pathname = usePathname();

  useEffect(openNotificationTarget, []);

  // Ouverte depuis l'écran d'accueil : sur Android, le navigateur partage ce stockage et ne proposera plus l'installation.
  useEffect(() => {
    if (standalone()) markInstalled();
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    const sw = serviceWorkers();
    if (!sw) return;
    // Appli Android : pas de service worker. Une page servie par lui n'a pas le pont de l'appli (imprimante,
    // alertes, version installée). On le retire, et on recharge une fois si la page actuelle venait de lui.
    if (isNativeApp() && nativePlatform() === "android") {
      sw.getRegistrations()
        .then(async (regs) => {
          await Promise.all(regs.map((r) => r.unregister()));
          if (regs.length && !bridgeReady() && !sessionStorage.getItem(BRIDGE_RELOAD)) {
            sessionStorage.setItem(BRIDGE_RELOAD, "1");
            location.reload();
          }
        })
        .catch(() => {});
      return;
    }
    sw.register("/sw.js").catch(() => {});
  }, []);

  useApplyEco();

  // L'application livreur, l'espace restaurant et l'admin affichent leur propre bandeau.
  if (/^\/(livreur|restaurant|admin|ecran)(\/|$)/.test(pathname)) return null;
  if (online) return <OutboxPrompt />;
  return <OfflineBanner />;
}

// Bandeau fin (planche 7) : ce qui est affiché date de la dernière réponse fraîche ; « Réessayer » recharge.
function OfflineBanner() {
  const t = useT();
  let at: number | null = null;
  try {
    at = Number(localStorage.getItem(LAST_FRESH_KEY)) || null;
  } catch {
    at = null;
  }
  const time = at ? new Date(at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : null;
  return (
    <div role="status" className="sticky top-0 z-50 flex items-center justify-between gap-3 bg-night-soft px-4 py-2 text-sm text-white">
      <span>
        <span aria-hidden>📡 </span>
        <span className="font-semibold text-amber-300">{t("Hors ligne.")}</span> {time ? t("Données du {time} affichées.", { time }) : t("Données gardées sur le téléphone.")}
      </span>
      <button onClick={() => location.reload()} className="shrink-0 underline">
        {t("Réessayer")}
      </button>
    </div>
  );
}

// Au retour du réseau : les envois en attente demandent une confirmation, rien ne part en silence.
function OutboxPrompt() {
  const t = useT();
  const items = useOutbox();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (items.length === 0) return null;
  const item = items[0];
  const go = async () => {
    setBusy(item.id);
    setError(null);
    try {
      const order = await send(item);
      router.push(`/commande/${order.code}`);
    } catch (e) {
      setError(isNetworkFailure(e) ? t("Toujours pas de réseau : réessayez dans un instant.") : (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div role="status" className="sticky top-0 z-50 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <p>
        <span aria-hidden>⏳ </span>
        <span className="font-semibold">{t("Réseau revenu.")}</span> {item.label}
        {item.estimate != null && ` · ${t("environ {amount}, recalculé à l'envoi", { amount: fcfa(item.estimate) })}`}
        {items.length > 1 && ` · ${t("{n} envois en attente", { n: items.length })}`}
      </p>
      {error && <p className="mt-1 text-red-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button onClick={go} disabled={busy === item.id} className="rounded-md bg-[#0e7c4a] px-3 py-2 font-bold text-white disabled:opacity-60">
          {busy ? t("Envoi…") : t("Confirmer et envoyer")}
        </button>
        <button onClick={() => drop(item.id)} className="rounded-md px-3 py-2 text-amber-900">
          {t("Supprimer")}
        </button>
      </div>
    </div>
  );
}
