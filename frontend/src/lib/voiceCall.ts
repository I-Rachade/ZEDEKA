"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveRefresh } from "@/lib/live";

// Appel dans l'appli entre le client et le livreur, par Internet (WebRTC, API src/voiceCall.ts) : aucun numéro n'est
// montré. L'API garde l'offre de l'appelant et la réponse de l'appelé ; la voix passe directement d'un téléphone à
// l'autre (ou par le relais TURN de Cloudflare quand le réseau l'exige).

// CUSTOMER ou DRIVER (commande) ; « team », « driver:<id> »… (appel direct, API src/directCall.ts).
export type CallFrom = string;
export type CallEndReason = "HANGUP" | "DECLINED" | "MISSED" | "CANCELLED" | "FAILED";
export type CallInfo = {
  id: string;
  from: CallFrom;
  mine: boolean;
  status: "RINGING" | "ACTIVE" | "ENDED";
  endReason: CallEndReason | null;
  offer: string | null;
  answer: string | null;
  at: string;
  answeredAt: string | null;
  ringsUntil: string;
};
// peer et closed : appel direct seulement (nom de la personne appelée, raison quand l'appel n'est pas permis).
export type CallState = { open: boolean; call: CallInfo | null; closed?: string | null; peer?: { key: string; name: string; detail: string | null } };

// Routes du client (/api/chat/:code/call) ou du livreur (/api/livreur/orders/:id/call).
export type CallApi = {
  read: () => Promise<CallState | null>;
  ice: () => Promise<{ iceServers: RTCIceServer[]; relayOnly?: boolean }>;
  start: (offer: string) => Promise<CallInfo>;
  answer: (id: string, answer: string) => Promise<CallInfo>;
  end: (id: string, reason?: "HANGUP" | "DECLINED" | "FAILED") => Promise<CallInfo>;
};

// Routes d'appel construites sur un client de l'API (livreur ou client connecté) : base, ex. « /zed/rides/abc/call ».
type Fetcher = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
export function callApiOn(fetcher: Fetcher, base: string): CallApi {
  return {
    read: () => fetcher<CallState>(base).catch(() => null),
    ice: () => fetcher<{ iceServers: RTCIceServer[]; relayOnly?: boolean }>(`${base}/ice`),
    start: (offer) => fetcher<CallInfo>(base, { method: "POST", body: { offer } }),
    answer: (id, answer) => fetcher<CallInfo>(`${base}/${encodeURIComponent(id)}/answer`, { method: "POST", body: { answer } }),
    end: (id, reason = "HANGUP") => fetcher<CallInfo>(`${base}/${encodeURIComponent(id)}/end`, { method: "POST", body: { reason } }),
  };
}

// Appel qui sonne ailleurs dans l'appli (bandeau « … vous appelle ») : url de l'écran qui y répond.
export type IncomingCall = { callId: string; kind: "order" | "ride" | "direct"; code: string; name: string | null; url: string; ringsUntil: string };

// Appel accepté depuis le bandeau : l'écran de la course décroche dès qu'il voit cet appel sonner.
export const ANSWER_KEY = "zedeka.answerCall";

// Appels refusés sur cet appareil. Sur une ligne partagée (équipe, restaurant), « Refuser » ne coupe que chez soi :
// l'appel sonne encore ailleurs, cet écran et le bandeau ne doivent plus le montrer.
const DECLINED_KEY = "zedeka.declinedCalls";
export function wasDeclined(id: string): boolean {
  try {
    return (JSON.parse(window.sessionStorage.getItem(DECLINED_KEY) ?? "[]") as string[]).includes(id);
  } catch {
    return false;
  }
}
function rememberDeclined(id: string) {
  try {
    const list = (JSON.parse(window.sessionStorage.getItem(DECLINED_KEY) ?? "[]") as string[]).filter((x) => x !== id).slice(-20);
    window.sessionStorage.setItem(DECLINED_KEY, JSON.stringify([...list, id]));
  } catch {
    // stockage indisponible : l'appel pourra sonner encore jusqu'à la fin de la sonnerie
  }
}

// Routes d'un appel direct avec une personne (« team », « driver:<id> »…) sur le client de l'API de l'appli.
export const directCallApi = (fetcher: Fetcher, peer: string): CallApi => callApiOn(fetcher, `/calls/with/${encodeURIComponent(peer)}`);

// Phase vue à l'écran.
export type Phase = "idle" | "starting" | "calling" | "incoming" | "connecting" | "active" | "ended";

// Candidats réseau rassemblés avant l'envoi (une seule offre, une seule réponse) : 3 s au plus.
const GATHER_MS = 3000;
// Relecture rapide pendant la sonnerie et l'appel (le temps réel réveille aussi l'écran).
const FAST_MS = 1500;

export const webrtcSupported = () => typeof window !== "undefined" && typeof RTCPeerConnection !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      window.clearTimeout(timer);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const timer = window.setTimeout(done, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

// Sonnerie jouée par le téléphone (sans fichier son) : deux bips toutes les 2 s, et vibration.
function ringer() {
  let ctx: AudioContext | null = null;
  try {
    ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  } catch {
    ctx = null;
  }
  const beep = () => {
    navigator.vibrate?.([400, 200, 400]);
    if (!ctx) return;
    for (const [start, freq] of [
      [0, 880],
      [0.45, 660],
    ] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 0.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + 0.42);
    }
  };
  beep();
  const timer = window.setInterval(beep, 2000);
  return () => {
    window.clearInterval(timer);
    navigator.vibrate?.(0);
    void ctx?.close().catch(() => {});
  };
}

export function useVoiceCall(api: CallApi | null, opts: { outgoingOnly?: boolean } = {}) {
  // outgoingOnly : on ne fait qu'appeler d'ici ; un appel entrant est laissé au bandeau global (pas de double sonnerie).
  const outgoingOnly = !!opts.outgoingOnly;
  const [state, setState] = useState<CallState | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [lastEnd, setLastEnd] = useState<CallEndReason | null>(null);
  // « Répondre » déjà touché dans le bandeau d'appel : on décroche dès que l'appel est lu.
  const [autoAnswer, setAutoAnswer] = useState(false);
  const pc = useRef<RTCPeerConnection | null>(null);
  const stream = useRef<MemoryStream>({ local: null });
  const audio = useRef<HTMLAudioElement | null>(null);
  const callId = useRef<string | null>(null);
  const answering = useRef(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  const cleanup = useCallback(() => {
    pc.current?.getSenders().forEach((s) => s.track?.stop());
    pc.current?.close();
    pc.current = null;
    stream.current.local?.getTracks().forEach((tr) => tr.stop());
    stream.current.local = null;
    if (audio.current) audio.current.srcObject = null;
    answering.current = false;
    setMuted(false);
  }, []);

  const finish = useCallback(
    (reason: CallEndReason | null) => {
      cleanup();
      callId.current = null;
      setStartedAt(null);
      setLastEnd(reason);
      setPhase(reason ? "ended" : "idle");
    },
    [cleanup],
  );

  // Connexion pair à pair avec le micro ; la voix de l'autre arrive dans l'élément audio caché.
  const connect = useCallback(async () => {
    const a = apiRef.current!;
    const local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    stream.current.local = local;
    const { iceServers, relayOnly } = await a.ice().catch(() => ({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] as RTCIceServer[], relayOnly: false }));
    // Relais TURN configuré : la voix passe par lui seul, les adresses IP des téléphones restent cachées.
    const peer = new RTCPeerConnection({ iceServers, iceTransportPolicy: relayOnly ? "relay" : "all" });
    local.getTracks().forEach((track) => peer.addTrack(track, local));
    peer.ontrack = (e) => {
      if (!audio.current) audio.current = new Audio();
      audio.current.autoplay = true;
      audio.current.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      void audio.current.play().catch(() => {});
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") {
        setPhase("active");
        setStartedAt((s) => s ?? Date.now());
      } else if (peer.connectionState === "failed") {
        const id = callId.current;
        if (id) void a.end(id, "FAILED").catch(() => {});
        setError("La voix ne passe pas sur ce réseau. Réessayez ou écrivez un message.");
        finish("FAILED");
      }
    };
    pc.current = peer;
    return peer;
  }, [finish]);

  const refresh = useCallback(async () => {
    const a = apiRef.current;
    if (!a) return;
    const s = await a.read().catch(() => null);
    if (!s) return;
    setState(s);
    const c = s.call;
    // Appel de l'autre qui sonne : on le montre (sauf si on est déjà dans un appel).
    if (c && !c.mine && c.status === "RINGING" && !callId.current) {
      if (outgoingOnly || wasDeclined(c.id)) return;
      callId.current = c.id;
      setLastEnd(null);
      setPhase("incoming");
      let chosen = false;
      try {
        chosen = window.sessionStorage.getItem(ANSWER_KEY) === c.id;
        if (chosen) window.sessionStorage.removeItem(ANSWER_KEY);
      } catch {
        chosen = false;
      }
      if (chosen) setAutoAnswer(true);
      return;
    }
    if (!c || c.id !== callId.current) {
      // Appel entrant disparu (annulé puis effacé) pendant qu'il sonnait.
      if (callId.current && !c) finish(null);
      return;
    }
    if (c.status === "ENDED") {
      finish(c.endReason);
      return;
    }
    // Notre appel décroché : on branche la réponse de l'autre.
    if (c.mine && c.status === "ACTIVE" && c.answer && pc.current && !pc.current.remoteDescription) {
      setPhase("connecting");
      await pc.current.setRemoteDescription({ type: "answer", sdp: c.answer }).catch(() => {
        setError("L'appel n'a pas pu se connecter.");
        void a.end(c.id, "FAILED").catch(() => {});
        finish("FAILED");
      });
    }
  }, [finish, outgoingOnly]);

  useLiveRefresh(() => void refresh(), { enabled: !!api, every: 4000 });
  // Pendant la sonnerie et l'appel : relecture rapide, même quand le temps réel est ouvert.
  const busy = phase === "calling" || phase === "incoming" || phase === "connecting" || phase === "active";
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void refresh(), FAST_MS);
    return () => window.clearInterval(timer);
  }, [busy, refresh]);
  useEffect(() => {
    void refresh();
  }, [refresh, api]);

  // Sonnerie pour l'appel entrant ; tonalité d'attente pour l'appelant (vibration seule).
  useEffect(() => {
    if (phase !== "incoming") return;
    return ringer();
  }, [phase]);

  // On quitte la page : on raccroche.
  useEffect(
    () => () => {
      const id = callId.current;
      if (id && pc.current) void apiRef.current?.end(id).catch(() => {});
      cleanup();
    },
    [cleanup],
  );

  const call = useCallback(async () => {
    const a = apiRef.current;
    if (!a || callId.current) return;
    setError(null);
    setLastEnd(null);
    setPhase("starting");
    try {
      const peer = await connect();
      await peer.setLocalDescription(await peer.createOffer());
      await gathered(peer);
      const c = await a.start(peer.localDescription!.sdp);
      callId.current = c.id;
      setPhase("calling");
    } catch (e) {
      cleanup();
      setPhase("idle");
      setError(micError(e) ?? (e instanceof Error ? e.message : "L'appel n'a pas abouti."));
    }
  }, [connect, cleanup]);

  const accept = useCallback(async () => {
    const a = apiRef.current;
    const c = state?.call;
    if (!a || !c || c.mine || !c.offer || answering.current) return;
    answering.current = true;
    setError(null);
    setPhase("connecting");
    try {
      const peer = await connect();
      await peer.setRemoteDescription({ type: "offer", sdp: c.offer });
      await peer.setLocalDescription(await peer.createAnswer());
      await gathered(peer);
      await a.answer(c.id, peer.localDescription!.sdp);
    } catch (e) {
      void a.end(c.id, "FAILED").catch(() => {});
      setError(micError(e) ?? (e instanceof Error ? e.message : "L'appel n'a pas abouti."));
      finish("FAILED");
    }
  }, [state, connect, finish]);

  const hangUp = useCallback(async () => {
    const a = apiRef.current;
    const id = callId.current;
    const declining = phase === "incoming";
    if (declining && id) rememberDeclined(id);
    finish(declining ? "DECLINED" : "HANGUP");
    if (a && id) await a.end(id, declining ? "DECLINED" : "HANGUP").catch(() => {});
  }, [phase, finish]);

  const toggleMute = useCallback(() => {
    const track = stream.current.local?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMuted(!track.enabled);
  }, []);

  const dismiss = useCallback(() => {
    setLastEnd(null);
    setError(null);
    if (!callId.current) setPhase("idle");
  }, []);

  useEffect(() => {
    if (!autoAnswer || phase !== "incoming" || !state?.call?.offer) return;
    setAutoAnswer(false);
    void accept();
  }, [autoAnswer, phase, state, accept]);

  return { open: !!state?.open, closed: state?.closed ?? null, peer: state?.peer ?? null, phase, error, muted, startedAt, lastEnd, call, accept, hangUp, toggleMute, dismiss, supported: webrtcSupported() };
}

type MemoryStream = { local: MediaStream | null };

function micError(e: unknown): string | null {
  const { name, message } = (e as { name?: string; message?: string } | null) ?? {};
  // Sur ordinateur, le message dit où débloquer le micro (cadenas du navigateur, réglages du Mac).
  const computer = typeof navigator !== "undefined" && !/Android|iPhone|iPad/i.test(navigator.userAgent);
  if (name === "NotAllowedError" && computer && /system/i.test(message ?? ""))
    return "Le Mac bloque le micro pour le navigateur : Réglages Système › Confidentialité et sécurité › Micro, cochez Google Chrome, puis relancez Chrome.";
  if (name === "NotAllowedError" || name === "SecurityError")
    return computer
      ? "Le micro est bloqué pour ce site : cliquez sur le cadenas à gauche de l'adresse, mettez Micro sur Autoriser, puis rechargez la page."
      : "Autorisez le micro pour appeler dans l'appli.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return computer ? "Aucun micro trouvé sur cet ordinateur. Branchez un casque ou un micro." : "Aucun micro trouvé sur ce téléphone.";
  if (name === "NotReadableError" || name === "AbortError")
    return "Le micro est déjà pris par une autre appli (WhatsApp, Zoom, Meet…). Fermez-la puis réessayez.";
  return null;
}
