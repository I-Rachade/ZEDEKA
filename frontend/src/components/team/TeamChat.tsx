"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { card, Skeleton } from "@/app/app/ui";
import { useT } from "@/lib/i18n/client";
import type { Fetcher } from "./TeamBoard";

// Appli d'équipe, étapes 4 et 4 bis (31 décembre 2026) : conversation de l'équipe, partagée par l'appli des livreurs
// salariés (/livreur/messages) et l'admin (/admin/messages-equipe). Fil « Équipe », messages privés et fils des
// courses ; texte, réponses rapides, photo, message vocal et position. Les statuts arrivent en messages automatiques.
// Relecture toutes les 5 s tant que l'écran est ouvert ; une notification arrive à chaque message.

type Message = {
  id: string;
  author: string;
  authorName: string;
  kind: "TEXT" | "QUICK" | "BOT" | "PHOTO" | "VOICE" | "LOCATION";
  body: string;
  hasFile?: boolean;
  durationMs?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  createdAt: string;
};
type Channel = { channel: string; title: string; private?: boolean; count?: number; lastAt?: string | null; last?: { authorName: string; body: string; createdAt: string } | null };
type Contact = { subject: string; name: string; kind: "STAFF" | "DRIVER"; channel: string };
// Fichier protégé (photo, son) chargé avec le jeton, rendu en adresse locale.
export type FileUrl = (path: string) => Promise<string | null>;

const PHOTO_MAX_SIDE = 1280;
const VOICE_MAX_MS = 60_000;

// Photo réduite à 1280 px en JPEG avant l'envoi (réseau mobile).
async function shrinkPhoto(file: File): Promise<{ data: string; contentType: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error("Photo illisible"))), "image/jpeg", 0.8));
  return { data: await toBase64(blob), contentType: "image/jpeg" };
}
async function toBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

function Attachment({ m, fileUrl, mine }: { m: Message; fileUrl: FileUrl; mine: boolean }) {
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!m.hasFile) return;
    let gone = false;
    let made: string | null = null;
    fileUrl(`/equipe/messages/${m.id}/file`).then((u) => {
      made = u;
      if (!gone) setUrl(u);
    });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [m.id, m.hasFile, fileUrl]);
  if (m.kind === "PHOTO")
    return url ? (
      // eslint-disable-next-line @next/next/no-img-element
      <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={t("Photo")} className="mt-1 max-h-64 rounded-xl" /></a>
    ) : (
      <span className="mt-1 block h-32 w-48 animate-pulse rounded-xl bg-black/10" />
    );
  if (m.kind === "VOICE")
    return (
      <span className="mt-1 flex items-center gap-2">
        {url ? <audio controls src={url} className="h-9 max-w-[14rem]" /> : <span className="h-9 w-48 animate-pulse rounded-full bg-black/10" />}
        {m.durationMs ? <span className={`whitespace-nowrap text-[12px] ${mine ? "text-emerald-100" : "text-stone-500"}`}>{Math.round(m.durationMs / 1000)} s</span> : null}
      </span>
    );
  if (m.kind === "LOCATION" && m.latitude != null && m.longitude != null)
    return (
      <a href={`https://www.google.com/maps?q=${m.latitude},${m.longitude}`} target="_blank" rel="noreferrer" className={`mt-1 flex items-center gap-2 rounded-xl px-3 py-2 font-medium ${mine ? "bg-white/15" : "bg-white"}`}>
        📍 {t("Ma position · ouvrir la carte")}
      </a>
    );
  return null;
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((p) => /^\p{L}/u.test(p))
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

function Thread({ fetcher, fileUrl, channel }: { fetcher: Fetcher; fileUrl: FileUrl; channel: string }) {
  const t = useT();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [me, setMe] = useState<string>("");
  const [quick, setQuick] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement | null>(null);
  const lastAt = useRef<string | null>(null);

  const load = useCallback(async () => {
    const after = lastAt.current ? `&after=${encodeURIComponent(lastAt.current)}` : "";
    try {
      const r = await fetcher<{ me: string; quick: string[]; messages: Message[] }>(`/equipe/messages?channel=${encodeURIComponent(channel)}${after}`);
      setMe(r.me);
      setQuick(r.quick);
      if (r.messages.length) lastAt.current = r.messages[r.messages.length - 1].createdAt;
      setMessages((old) => {
        const seen = new Set((old ?? []).map((m) => m.id));
        return [...(old ?? []), ...r.messages.filter((m) => !seen.has(m.id))];
      });
    } catch (e) {
      setError((e as Error).message);
      setMessages((old) => old ?? []);
    }
  }, [fetcher, channel]);

  useEffect(() => {
    lastAt.current = null;
    setMessages(null);
    load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && load(), 5_000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages?.length]);

  const post = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fetcher("/equipe/messages", { method: "POST", body: { channel, ...payload } });
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async (body: string, isQuick = false) => {
    if (!body.trim()) return;
    if ((await post({ body, kind: isQuick ? "QUICK" : "TEXT" })) && !isQuick) setText("");
  };
  const photoInput = useRef<HTMLInputElement | null>(null);
  const sendPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      await post({ kind: "PHOTO", ...(await shrinkPhoto(file)) });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const sendPlace = () => {
    if (!("geolocation" in navigator)) return setError(t("Position indisponible sur cet appareil."));
    navigator.geolocation.getCurrentPosition(
      (p) => post({ kind: "LOCATION", latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => setError(t("Autorisez la position pour la partager.")),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };
  // Message vocal : un toucher pour enregistrer, un autre pour envoyer (60 s au plus).
  const recorder = useRef<{ rec: MediaRecorder; started: number; timer: number } | null>(null);
  const [recording, setRecording] = useState(false);
  const toggleVoice = async () => {
    if (recorder.current) return recorder.current.rec.stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        const r = recorder.current;
        recorder.current = null;
        setRecording(false);
        stream.getTracks().forEach((tr) => tr.stop());
        if (r) window.clearTimeout(r.timer);
        const durationMs = Math.min(VOICE_MAX_MS, Date.now() - (r?.started ?? Date.now()));
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (durationMs < 500 || !blob.size) return;
        await post({ kind: "VOICE", data: await toBase64(blob), contentType: blob.type, durationMs: Math.max(1, durationMs) });
      };
      rec.start();
      recorder.current = { rec, started: Date.now(), timer: window.setTimeout(() => rec.stop(), VOICE_MAX_MS) };
      setRecording(true);
    } catch {
      setError(t("Autorisez le micro pour envoyer un message vocal."));
    }
  };

  return (
    <section className={`${card} flex min-h-[60vh] flex-col`}>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {!messages ? (
          <Skeleton rows={3} />
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-stone-500">{t("Pas encore de message. Écrivez le premier.")}</p>
        ) : (
          messages.map((m) =>
            m.kind === "BOT" ? (
              <p key={m.id} className="text-center text-[12px] text-stone-500">
                <span className="rounded-full bg-stone-100 px-2.5 py-1">
                  {m.body} · {hhmm(m.createdAt)}
                </span>
              </p>
            ) : m.author === me ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[80%] rounded-2xl rounded-br-md bg-emerald-600 px-3 py-2 text-[15px] text-white">
                  {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  <Attachment m={m} fileUrl={fileUrl} mine />
                  <p className="mt-0.5 text-right text-[11px] text-emerald-100">{hhmm(m.createdAt)}</p>
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex items-end gap-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-stone-100 text-[11px] font-semibold text-stone-600">{initials(m.authorName)}</span>
                <div className="max-w-[80%] rounded-2xl rounded-bl-md bg-stone-100 px-3 py-2 text-[15px]">
                  <p className="text-[12px] font-semibold text-stone-600">{m.authorName}</p>
                  {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  <Attachment m={m} fileUrl={fileUrl} mine={false} />
                  <p className="mt-0.5 text-right text-[11px] text-stone-400">{hhmm(m.createdAt)}</p>
                </div>
              </div>
            ),
          )
        )}
        <div ref={end} />
      </div>
      <div className="border-t border-stone-100 p-3">
        <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
          {quick.map((q) => (
            <button key={q} disabled={busy} onClick={() => send(q, true)} className="shrink-0 rounded-full bg-emerald-50 px-3 py-1.5 text-[13px] font-medium text-emerald-800 disabled:opacity-50">
              {t(q)}
            </button>
          ))}
        </div>
        <input ref={photoInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => sendPhoto(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <button type="button" disabled={busy || recording} onClick={() => photoInput.current?.click()} aria-label={t("Envoyer une photo")} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-stone-100 text-lg disabled:opacity-40">
            📷
          </button>
          <button type="button" disabled={busy} onClick={toggleVoice} aria-label={recording ? t("Envoyer le message vocal") : t("Enregistrer un message vocal")} className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-lg disabled:opacity-40 ${recording ? "animate-pulse bg-red-600 text-white" : "bg-stone-100"}`}>
            {recording ? "■" : "🎤"}
          </button>
          <button type="button" disabled={busy || recording} onClick={sendPlace} aria-label={t("Partager ma position")} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-stone-100 text-lg disabled:opacity-40">
            📍
          </button>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={1}
            maxLength={500}
            placeholder={t("Écrire à l'équipe…")}
            aria-label={t("Message")}
            className="min-h-11 min-w-0 flex-1 resize-none rounded-2xl border border-stone-200 bg-surface px-3 py-2.5 text-[15px]"
          />
          <button disabled={busy || !text.trim()} className="h-11 rounded-full bg-emerald-600 px-4 font-semibold text-white disabled:opacity-40">
            {t("Envoyer")}
          </button>
        </form>
        {recording && <p className="mt-2 text-sm font-medium text-red-700">{t("Enregistrement… touchez ■ pour envoyer (60 s au plus).")}</p>}
        {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
        <p className="mt-2 text-[11px] text-stone-400">{t("N'écrivez pas le numéro ni l'adresse d'un client ici.")}</p>
      </div>
    </section>
  );
}

export function TeamChat({ fetcher, fileUrl, wide = false }: { fetcher: Fetcher; fileUrl: FileUrl; wide?: boolean }) {
  const t = useT();
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [channel, setChannel] = useState("team");
  // Fil d'une course ouvert depuis le tableau « Qui fait quoi » (?fil=order:ZD-1042).
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("fil");
    if (wanted && /^(order|dm):[A-Za-z0-9:_~-]{3,160}$/.test(wanted)) setChannel(wanted);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const load = () => fetcher<{ channels: Channel[] }>("/equipe/channels").then((r) => setChannels(r.channels), (e: Error) => setError(e.message));
    load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, [fetcher]);
  if (error) return <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  const base: Channel[] = channels ?? [{ channel: "team", title: "Équipe" }];
  const openPicker = () => {
    setPicking(true);
    if (!contacts) fetcher<{ contacts: Contact[] }>("/equipe/contacts").then((r) => setContacts(r.contacts), (e: Error) => setError(e.message));
  };
  const pickedName = contacts?.find((c) => c.channel === channel)?.name;
  const list = base.some((c) => c.channel === channel)
    ? base
    : [...base, { channel, private: channel.startsWith("dm:"), title: channel.startsWith("dm:") ? (pickedName ?? t("Message privé")) : `Course ${channel.slice("order:".length)}` }];
  return (
    <div className={wide ? "grid gap-4 lg:grid-cols-[18rem_1fr] [&>*]:min-w-0" : "space-y-3"}>
      <div className={wide ? `${card} h-fit divide-y divide-stone-100` : "flex gap-2 overflow-x-auto"}>
        <button
          onClick={openPicker}
          className={wide ? "block w-full px-4 py-3 text-left font-semibold text-emerald-700" : "shrink-0 rounded-full bg-emerald-600 px-3 py-1.5 text-[13px] font-semibold text-white"}
        >
          {t("+ Message privé")}
        </button>
        {list.map((c) => (
          <button
            key={c.channel}
            onClick={() => setChannel(c.channel)}
            className={
              wide
                ? `block w-full px-4 py-3 text-left ${channel === c.channel ? "bg-emerald-50" : ""}`
                : `shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium ${channel === c.channel ? "bg-night text-white" : "bg-surface text-stone-600"}`
            }
          >
            <span className="font-medium">
              {c.private && "🔒 "}
              {c.channel === "team" ? t("Équipe") : c.title}
            </span>
            {wide && c.last && <span className="mt-0.5 block truncate text-[12px] text-stone-500">{`${c.last.authorName} : ${c.last.body}`}</span>}
            {wide && c.count != null && <span className="mt-0.5 block text-[12px] text-stone-500">{t("{n} message(s)", { n: c.count })}</span>}
          </button>
        ))}
      </div>
      <Thread key={channel} fetcher={fetcher} fileUrl={fileUrl} channel={channel} />
      {picking && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/30 sm:items-center sm:justify-center" onClick={() => setPicking(false)}>
          <div className="max-h-[70vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-4 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-lg font-semibold">{t("Message privé à…")}</p>
            {!contacts ? (
              <Skeleton rows={3} />
            ) : (
              <ul className="mt-2 divide-y divide-stone-100">
                {contacts.map((c) => (
                  <li key={c.subject}>
                    <button
                      onClick={() => {
                        setChannel(c.channel);
                        setPicking(false);
                      }}
                      className="flex w-full items-center gap-3 py-3 text-left"
                    >
                      <span className="grid h-9 w-9 place-items-center rounded-full bg-stone-100 text-[12px] font-semibold text-stone-600">{initials(c.name)}</span>
                      <span className="flex-1">
                        <span className="block font-medium">{c.name}</span>
                        <span className="block text-[12px] text-stone-500">{c.kind === "DRIVER" ? t("Livreur salarié") : t("Bureau")}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
