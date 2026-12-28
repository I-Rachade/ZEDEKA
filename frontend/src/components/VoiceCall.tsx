"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/panel/icons";
import { useT } from "@/lib/i18n/client";
import { useLiveRefresh } from "@/lib/live";
import { ANSWER_KEY, type IncomingCall, type useVoiceCall, wasDeclined } from "@/lib/voiceCall";

type Call = ReturnType<typeof useVoiceCall>;

const END_TEXT = {
  HANGUP: "Appel terminé",
  DECLINED: "Appel refusé",
  MISSED: "Pas de réponse",
  CANCELLED: "Appel annulé",
  FAILED: "Appel interrompu",
} as const;

function duration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Bouton rond « Appeler dans l'appli » (suivi du client, course du livreur).
export function CallButton({ call, label, className = "grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#0a6a3f] text-white" }: { call: Call; label: string; className?: string }) {
  const busy = call.phase !== "idle" && call.phase !== "ended";
  return (
    <button type="button" onClick={() => void call.call()} disabled={busy} aria-label={label} title={label} className={`${className} disabled:opacity-60`}>
      <Icon name="phone" className="h-5 w-5" />
    </button>
  );
}

// Écran d'appel par-dessus la page : sonnerie entrante (Répondre / Refuser), appel en cours (minuteur, micro, raccrocher),
// fin d'appel et erreurs (micro refusé, réseau).
export function CallOverlay({ call, peer, fallback }: { call: Call; peer: string; fallback?: { href: string; label: string } | null }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  const shown = call.phase !== "idle" || !!call.error;
  useEffect(() => {
    if (call.phase !== "active") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [call.phase]);
  // Fin d'appel affichée 3 s, puis l'écran se ferme seul.
  useEffect(() => {
    if (call.phase !== "ended" || call.error) return;
    const timer = window.setTimeout(call.dismiss, 3000);
    return () => window.clearTimeout(timer);
  }, [call.phase, call.error, call.dismiss]);
  if (!shown) return null;

  const status =
    call.phase === "incoming"
      ? t("Appel entrant dans l'appli")
      : call.phase === "starting"
        ? t("Préparation de l'appel…")
        : call.phase === "calling"
          ? t("Ça sonne…")
          : call.phase === "connecting"
            ? t("Connexion…")
            : call.phase === "active"
              ? call.startedAt
                ? duration(now - call.startedAt)
                : t("En ligne")
              : call.lastEnd
                ? t(END_TEXT[call.lastEnd])
                : "";

  return (
    <div role="dialog" aria-modal="true" aria-label={t("Appel avec {name}", { name: peer })} className="fixed inset-0 z-[3000] flex flex-col items-center justify-between bg-ink-deep/95 px-6 pb-12 pt-20 text-white">
      <div className="text-center">
        <div className={`mx-auto grid h-24 w-24 place-items-center rounded-full bg-white/10 ${call.phase === "incoming" || call.phase === "calling" ? "animate-pulse" : ""}`}>
          <Icon name="phone" className="h-10 w-10" />
        </div>
        <p className="mt-6 text-2xl font-bold">{peer}</p>
        <p className="mt-2 text-[15px] text-white/80 tabular-nums">{status}</p>
        <p className="mt-1 text-[12px] text-white/60">{t("Appel par Internet : votre numéro reste caché.")}</p>
        {call.error && <p className="mt-4 rounded-xl bg-red-500/20 px-4 py-3 text-sm text-red-100">{t(call.error)}</p>}
      </div>

      {call.phase === "incoming" ? (
        <div className="flex w-full max-w-xs justify-between">
          <button type="button" onClick={() => void call.hangUp()} className="flex flex-col items-center gap-2 text-sm">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-red-600">
              <Icon name="close" className="h-7 w-7" />
            </span>
            {t("Refuser")}
          </button>
          <button type="button" onClick={() => void call.accept()} className="flex flex-col items-center gap-2 text-sm">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-emerald-500">
              <Icon name="phone" className="h-7 w-7" />
            </span>
            {t("Répondre")}
          </button>
        </div>
      ) : call.phase === "ended" || call.phase === "idle" ? (
        <div className="flex w-full max-w-xs flex-col gap-3">
          {fallback && (call.lastEnd === "FAILED" || call.lastEnd === "MISSED" || call.error) && (
            <a href={fallback.href} className="rounded-xl bg-white/10 px-4 py-3 text-center font-semibold">
              {t(fallback.label)}
            </a>
          )}
          <button type="button" onClick={call.dismiss} className="rounded-xl bg-white px-4 py-3 font-bold text-ink-deep">
            {t("Fermer")}
          </button>
        </div>
      ) : (
        <div className="flex w-full max-w-xs justify-between">
          <button type="button" onClick={call.toggleMute} disabled={call.phase !== "active" && call.phase !== "connecting"} className="flex flex-col items-center gap-2 text-sm disabled:opacity-40">
            <span className={`grid h-16 w-16 place-items-center rounded-full ${call.muted ? "bg-white text-ink-deep" : "bg-white/15"}`}>
              <Icon name="mute" className="h-7 w-7" />
            </span>
            {call.muted ? t("Micro coupé") : t("Couper le micro")}
          </button>
          <button type="button" onClick={() => void call.hangUp()} className="flex flex-col items-center gap-2 text-sm">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-red-600">
              <Icon name="phone" className="h-7 w-7 rotate-[135deg]" />
            </span>
            {t("Raccrocher")}
          </button>
        </div>
      )}
    </div>
  );
}

// Bandeau « … vous appelle » partout dans l'appli (livreur, client connecté) quand l'appel sonne pour une course
// dont l'écran n'est pas ouvert. « Répondre » ouvre cet écran et décroche aussitôt (lib/voiceCall.ts, ANSWER_KEY).
export function IncomingCallBanner({ read }: { read: (() => Promise<IncomingCall | null>) | null }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const [call, setCall] = useState<IncomingCall | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const check = useCallback(() => {
    if (!read) return;
    // Certains clients de l'API rendent {} au lieu de null quand rien ne sonne.
    read().then((c) => setCall(c?.callId ? c : null), () => {});
  }, [read]);
  useLiveRefresh(check, { enabled: !!read, every: 5000 });
  useEffect(() => {
    if (!call) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [call]);
  const ringing = !!call && new Date(call.ringsUntil).getTime() > now && !wasDeclined(call.callId);
  // L'écran de la course (ou de cette personne, pour un appel direct) est déjà ouvert : c'est lui qui sonne.
  const here = !!call && (call.kind === "direct" ? `${pathname}${typeof window === "undefined" ? "" : window.location.search}`.startsWith(call.url) : pathname === call.url.split("?")[0]);
  const visible = ringing && !here;
  useEffect(() => {
    if (!visible) return;
    navigator.vibrate?.([400, 200, 400]);
    const timer = window.setInterval(() => navigator.vibrate?.([400, 200, 400]), 2000);
    return () => {
      window.clearInterval(timer);
      navigator.vibrate?.(0);
    };
  }, [visible]);
  if (!visible || !call) return null;
  const answer = () => {
    try {
      window.sessionStorage.setItem(ANSWER_KEY, call.callId);
    } catch {
      // stockage indisponible : l'écran montrera « Répondre »
    }
    setCall(null);
    router.push(call.url);
  };
  return (
    <div role="alert" className="fixed inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[2500] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-ink-deep px-4 py-3 text-white shadow-2xl">
      <span className="grid h-10 w-10 shrink-0 animate-pulse place-items-center rounded-full bg-emerald-500">
        <Icon name="phone" className="h-5 w-5" />
      </span>
      <p className="min-w-0 flex-1 text-sm">
        <strong className="block truncate">{call.name ? t("{name} vous appelle", { name: call.name }) : t("Appel entrant")}</strong>
        <span className="text-white/70">{t("Appel dans l'appli · {code}", { code: call.code })}</span>
      </p>
      <button type="button" onClick={answer} className="rounded-full bg-emerald-500 px-4 py-2 text-sm font-bold">
        {t("Répondre")}
      </button>
    </div>
  );
}
