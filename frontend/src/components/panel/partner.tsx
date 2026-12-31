"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n, useT } from "@/lib/i18n/client";
import { createAlertChannel, FirebaseMessaging, hasCallRinger, isNativeApp, nativeAlertsMissing, nativePlatform } from "@/lib/native";
import { Icon } from "./icons";
import { serviceWorkers } from "@/lib/sw";

// Outils de l'espace restaurant : alarme de commande, écran allumé, notifications,
// ouvert/fermé. Chaque espace fournit son client d'API.

export type PartnerClient = {
  area: string;
  base: string; // /restaurant
  apiFetch: <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
  saveSession: (token: string, name?: string) => void;
  logout: () => void;
};

// --- Écran allumé tant que l'espace est ouvert (Wake Lock, si le navigateur le permet) ---

type Sentinel = { release: () => Promise<void> };

export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<Sentinel> } };
    if (!enabled || !nav.wakeLock) return;
    let lock: Sentinel | null = null;
    const acquire = () => {
      if (document.visibilityState === "visible") nav.wakeLock?.request("screen").then((l) => (lock = l), () => {});
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      document.removeEventListener("visibilitychange", acquire);
      lock?.release().catch(() => {});
    };
  }, [enabled]);
}

// --- Alarme : sonnerie en boucle jusqu'à ce que le partenaire ouvre la commande ---

function ring(ctx: AudioContext) {
  [0, 0.18, 0.36, 0.7, 0.88, 1.06].forEach((start, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = i % 2 ? 988 : 784;
    gain.gain.setValueAtTime(0.18, ctx.currentTime + start);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(ctx.currentTime + start);
    osc.stop(ctx.currentTime + start + 0.16);
  });
}

// Sonnerie « connexion perdue » : grave et descendante, pour ne pas la confondre avec une nouvelle commande.
function ringLost(ctx: AudioContext) {
  [0, 0.45].forEach((start) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(523, ctx.currentTime + start);
    osc.frequency.exponentialRampToValueAtTime(262, ctx.currentTime + start + 0.4);
    gain.gain.setValueAtTime(0.16, ctx.currentTime + start);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + 0.4);
    osc.connect(gain).connect(ctx.destination);
    osc.start(ctx.currentTime + start);
    osc.stop(ctx.currentTime + start + 0.4);
  });
}

// Les navigateurs n'autorisent le son qu'après un geste : on prépare le contexte audio au premier toucher.
let audio: AudioContext | null = null;
function unlockAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") audio.resume().catch(() => {});
  } catch {
    // son indisponible
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", unlockAudio, { capture: true });
  window.addEventListener("keydown", unlockAudio, { capture: true });
}

// Sonne et vibre toutes les 2,5 s (ou au rythme donné) tant que « ringing » ; indique si le navigateur bloque encore le son.
// tone « lost » : sonnerie distincte de la perte de connexion.
export function useRinging(ringing: boolean, everyMs = 2500, tone: "order" | "lost" = "order") {
  const [soundBlocked, setSoundBlocked] = useState(false);
  useEffect(() => {
    if (!ringing) return;
    const play = () => {
      unlockAudio();
      if (!audio || audio.state !== "running") {
        setSoundBlocked(true);
        return;
      }
      setSoundBlocked(false);
      if (tone === "lost") ringLost(audio);
      else ring(audio);
      navigator.vibrate?.(tone === "lost" ? [1000] : [400, 200, 400]);
    };
    play();
    const t = setInterval(play, everyMs);
    return () => clearInterval(t);
  }, [ringing, everyMs, tone]);
  return soundBlocked;
}

// `quick` : une action principale dans l'alarme même (ex. « Accepter · 15 min » chez le restaurant), avec un aperçu
// de la commande. Sans elle, l'alarme ne propose que « Voir ».
export type AlarmQuickAction = { preview: React.ReactNode; label: string; busy?: boolean; error?: string | null; onRun: () => void; onView?: () => void };

// Commandes déjà ouvertes (« Voir ») sur cet appareil, gardées même après un rechargement ou un redémarrage.
function readIds(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// `pending` : identifiants des commandes en attente (pouls). L'alarme sonne tant qu'une d'elles n'a pas été ouverte
// sur cet appareil. Avant, elle comparait des nombres : une commande acceptée et une nouvelle arrivées dans les mêmes
// 5 s laissaient le compte inchangé, et la nouvelle ne sonnait pas.
export function OrderAlarm({ area, pending, label, onView, quick }: { area: string; pending: string[]; label: (n: number) => string; onView: () => void; quick?: AlarmQuickAction | null }) {
  const key = `zedeka-${area}-alarm-opened`;
  const [opened, setOpenedState] = useState<string[]>(() => readIds(key));
  const setOpened = useCallback(
    (ids: string[]) => {
      setOpenedState(ids);
      try {
        localStorage.setItem(key, JSON.stringify(ids));
      } catch {
        // stockage indisponible : l'alarme resonnera après un rechargement
      }
    },
    [key],
  );
  const unopened = pending.filter((id) => !opened.includes(id));
  const ringing = unopened.length > 0;
  const soundBlocked = useRinging(ringing);
  const t = useT();

  // Commandes sorties de l'attente (acceptées, refusées, annulées) : oubliées, la liste reste courte.
  useEffect(() => {
    const kept = opened.filter((id) => pending.includes(id));
    if (kept.length < opened.length) setOpened(kept);
  }, [pending, opened, setOpened]);
  const markOpened = () => setOpened([...new Set([...opened, ...pending])]);

  if (!ringing) return null;
  return (
    <div role="alertdialog" aria-label={label(unopened.length)} className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-6 bg-[#0a6a3f] p-6 text-center text-white">
      <span className="relative grid h-24 w-24 place-items-center rounded-full bg-sun text-ink-deep">
        <span className="anim-wave absolute inset-0 rounded-full border-4 border-sun" aria-hidden="true" />
        <Icon name="bell" className="anim-shake h-12 w-12" />
      </span>
      <div>
        <p className="text-3xl font-bold">{label(unopened.length)}</p>
        <p className="mt-2 text-[#d3eede]">{quick ? t("Acceptez d'un geste : le client attend votre réponse.") : unopened.length > 1 ? t("Ouvrez-les pour les accepter : les clients attendent votre réponse.") : t("Ouvrez-la pour l'accepter : le client attend votre réponse.")}</p>
      </div>
      {soundBlocked && <p className="rounded-lg bg-white/15 px-3 py-2 text-sm">{t("Touchez l'écran une fois pour activer la sonnerie.")}</p>}
      {quick ? (
        <>
          <div className="w-full max-w-xs rounded-2xl bg-white/10 p-4 text-left">{quick.preview}</div>
          {quick.error && <p className="w-full max-w-xs rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{quick.error}</p>}
          <button
            onClick={quick.onRun}
            disabled={quick.busy}
            className="w-full max-w-xs rounded-2xl bg-surface px-6 py-4 text-lg font-bold text-emerald-800 shadow-lg disabled:opacity-60"
          >
            {quick.busy ? "…" : quick.label}
          </button>
          <button
            onClick={() => {
              markOpened();
              (quick.onView ?? onView)();
            }}
            className="min-h-11 px-4 text-[15px] font-semibold text-white underline underline-offset-4"
          >
            {t("Voir le détail ou refuser")}
          </button>
        </>
      ) : (
        <button
          onClick={() => {
            markOpened();
            onView();
          }}
          className="w-full max-w-xs rounded-2xl bg-surface px-6 py-4 text-lg font-bold text-emerald-800 shadow-lg"
        >
          {t("Voir")}
        </button>
      )}
    </div>
  );
}

// --- Notifications : Web Push dans le navigateur, Firebase dans les applications Android et iOS ---

function base64ToBytes(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

function readFlag(key: string) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // stockage indisponible : les alertes se réactiveront à la prochaine ouverture
  }
}

// Adresse d'abonnement de cet appareil (navigateur ou application), pour régler ses alertes ; null sans abonnement.
export async function pushEndpoint(): Promise<string | null> {
  try {
    if (isNativeApp()) {
      const { token } = await FirebaseMessaging.getToken();
      return token ? `fcm:${token}` : null;
    }
    const reg = await serviceWorkers()?.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub?.endpoint ?? null;
  } catch {
    return null;
  }
}

export type PushState = "unsupported" | "denied" | "off" | "on" | "loading";

export function usePush(api: Pick<PartnerClient, "apiFetch">) {
  const [state, setState] = useState<PushState>("loading");
  const [devices, setDevices] = useState<number | null>(null);
  const native = isNativeApp();
  const offKey = "zedeka.nativePushOff";

  // Application Android ou iOS : jeton Firebase, réenregistré à chaque ouverture (il peut changer).
  const registerNative = useCallback(async () => {
    await createAlertChannel();
    const { token } = await FirebaseMessaging.getToken();
    const r = await api.apiFetch<{ devices: number }>("/push/native", { method: "POST", body: { token, platform: nativePlatform(), ringer: hasCallRinger() } });
    setDevices(r.devices);
  }, [api]);

  const refresh = useCallback(async () => {
    if (native) {
      try {
        const { receive } = await FirebaseMessaging.checkPermissions();
        if (receive === "denied") return setState("denied");
        if (receive !== "granted" || readFlag(offKey)) return setState("off");
        await registerNative();
        setState("on");
      } catch {
        setState("unsupported");
      }
      return;
    }
    const sw = serviceWorkers();
    if (!sw || !("PushManager" in window) || !("Notification" in window)) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("denied");
      return;
    }
    const reg = await sw.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    setState(sub && Notification.permission === "granted" ? "on" : "off");
    api.apiFetch<{ devices: number }>("/push").then((r) => setDevices(r.devices), () => {});
  }, [api, native, registerNative]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const enable = useCallback(async () => {
    setState("loading");
    try {
      if (native) {
        const { receive } = await FirebaseMessaging.requestPermissions();
        if (receive !== "granted") {
          setState(receive === "denied" ? "denied" : "off");
          return false;
        }
        writeFlag(offKey, false);
        await registerNative();
        setState("on");
        return true;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return false;
      }
      const sw = serviceWorkers();
      if (!sw) throw new Error("service worker indisponible");
      const reg = (await sw.getRegistration()) ?? (await sw.register("/sw.js"));
      await sw.ready;
      const { publicKey } = await api.apiFetch<{ publicKey: string }>("/push/key");
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes(publicKey) }));
      const r = await api.apiFetch<{ devices: number }>("/push", { method: "POST", body: sub.toJSON() });
      setDevices(r.devices);
      setState("on");
      return true;
    } catch {
      setState("off");
      return false;
    }
  }, [api, native, registerNative]);

  const disable = useCallback(async () => {
    if (native) {
      const token = await FirebaseMessaging.getToken().then((t) => t.token, () => "");
      if (token) await api.apiFetch("/push", { method: "DELETE", body: { endpoint: `fcm:${token}` } }).catch(() => {});
      await FirebaseMessaging.deleteToken().catch(() => {});
      writeFlag(offKey, true);
      // L'autorisation reste donnée au système : les alertes sont coupées tant qu'on ne les réactive pas.
      setState("off");
      return;
    }
    const reg = await serviceWorkers()?.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api.apiFetch("/push", { method: "DELETE", body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe();
    }
    refresh();
  }, [api, native, refresh]);

  const test = useCallback(() => api.apiFetch<{ sent: number }>("/push/test", { method: "POST" }), [api]);

  return { state, devices, enable, disable, test, refresh };
}

// « Plus tard » : la proposition revient au bout de 7 jours (avant : jamais, et 3 restaurants sur 18 seulement
// recevaient les alertes).
const PUSH_ASK_AGAIN_MS = 7 * 24 * 3_600_000;

// Proposé au démarrage tant que les alertes ne sont ni activées ni refusées sur cet appareil.
export function PushBanner({ api, what }: { api: PartnerClient; what: string }) {
  const push = usePush(api);
  const t = useT();
  const key = `zedeka-${api.area}-push-asked`;
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      // Heure du dernier « Plus tard » ; l'ancienne valeur « 1 » vaut une date très ancienne : on repropose.
      const at = Number(localStorage.getItem(key) ?? 0);
      setDismissed(at > 0 && Date.now() - at < PUSH_ASK_AGAIN_MS);
    } catch {
      setDismissed(false);
    }
  }, [key]);
  const dismiss = () => {
    try {
      localStorage.setItem(key, String(Date.now()));
    } catch {
      // stockage indisponible : la proposition reviendra
    }
    setDismissed(true);
  };
  // Appli sans le module des notifications : le dire à chaque ouverture (pas de « Plus tard »), sinon personne ne
  // s'aperçoit que l'appareil ne sonnera jamais.
  if (push.state === "unsupported" && nativeAlertsMissing())
    return (
      <div role="alert" className="mb-4 flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <Icon name="bell" className="h-5 w-5 shrink-0 text-amber-700" />
        <p className="flex-1">{t("Cette version de l'appli ne reçoit pas les alertes. Installez la dernière version de l'appli Zedeka sur cet appareil.")}</p>
      </div>
    );
  if (dismissed || push.state !== "off") return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
      <Icon name="bell" className="h-5 w-5 shrink-0 text-emerald-700" />
      <p className="min-w-48 flex-1">{t("Recevez une alerte pour chaque {what}, même quand cette page est fermée.", { what: t(what) })}</p>
      <button onClick={() => push.enable().then((ok) => ok && dismiss())} className="rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white">
        {t("Activer les alertes")}
      </button>
      <button onClick={dismiss} className="px-2 py-2 text-emerald-800">
        {t("Plus tard")}
      </button>
    </div>
  );
}

// --- Ouvert / fermé, avec durée ---

export const DURATIONS = [
  { value: "30m", label: "30 minutes" },
  { value: "1h", label: "1 heure" },
  { value: "tomorrow", label: "Jusqu'à demain matin" },
  { value: "indefinite", label: "Jusqu'à réouverture" },
] as const;

// availability : ouverture vue par les clients (horaires compris), renvoyée par /me.
export type OpenState = { temporarilyClosed: boolean; closedUntil: string | null; availability?: { open: boolean; reason: string | null } };

export function isClosed(s: OpenState, now = Date.now()) {
  return s.temporarilyClosed && (!s.closedUntil || new Date(s.closedUntil).getTime() > now);
}

const hour = (iso: string, locale: string) =>
  new Date(iso).toLocaleString(locale, { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });

export function OpenSwitch({ api, state, onChange }: { api: PartnerClient; state: OpenState | null; onChange: () => void }) {
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const { t, locale } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  if (!state) return null;
  const closed = isClosed(state);
  // Pas fermé à la main, mais en dehors des horaires de la semaine : les clients ne peuvent pas commander.
  const offHours = !closed && state.availability?.open === false;

  async function set(open: boolean, duration?: string) {
    setBusy(true);
    try {
      await api.apiFetch("/status", { method: "PATCH", body: { open, duration } });
      onChange();
      window.dispatchEvent(new Event("zedeka:status-changed"));
    } finally {
      setBusy(false);
      setMenu(false);
    }
  }

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setMenu((m) => !m)}
        disabled={busy}
        aria-haspopup="menu"
        className={`flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-2 text-sm font-semibold ${closed ? "bg-stone-200 text-stone-700" : offHours ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-800"}`}
      >
        <span className={`h-2.5 w-2.5 rounded-full ${closed ? "bg-stone-500" : offHours ? "bg-amber-500" : "bg-emerald-500"}`} />
        {closed ? t("Fermé") : offHours ? t("Hors horaires") : t("Ouvert")}
      </button>
      {menu && (
        <div role="menu" className="absolute right-0 z-50 mt-1 w-64 rounded-xl border border-stone-200 bg-surface p-1 text-sm shadow-lg">
          {closed ? (
            <>
              <p className="px-3 py-2 text-xs text-stone-500">{state.closedUntil ? t("Fermé jusqu'à {time}", { time: hour(state.closedUntil, locale) }) : t("Fermé jusqu'à réouverture")}</p>
              <button role="menuitem" onClick={() => set(true)} className="w-full rounded-lg px-3 py-2 text-left font-semibold text-emerald-700 hover:bg-stone-100">
                {t("Rouvrir maintenant")}
              </button>
            </>
          ) : (
            <>
              {offHours && state.availability?.reason && <p className="px-3 py-2 text-xs font-medium text-amber-900">{state.availability.reason}</p>}
              <p className="px-3 py-2 text-xs text-stone-500">{t("Fermer temporairement (les horaires restent valables)")}</p>
              {DURATIONS.map((d) => (
                <button key={d.value} role="menuitem" onClick={() => set(false, d.value)} className="w-full rounded-lg px-3 py-2 text-left hover:bg-stone-100">
                  {t(d.label)}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
