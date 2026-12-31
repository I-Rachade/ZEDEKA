"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { card, Skeleton } from "@/app/app/ui";
import { useT } from "@/lib/i18n/client";
import type { Fetcher } from "./TeamBoard";

// Appli d'équipe, étape 4 (31 décembre 2026) : conversation de l'équipe, partagée par l'appli des livreurs salariés
// (/livreur/messages) et l'admin (/admin/messages-equipe). Fil « Équipe » et fils des courses ; les statuts arrivent
// en messages automatiques. Relecture toutes les 5 s tant que l'écran est ouvert.

type Message = { id: string; author: string; authorName: string; kind: "TEXT" | "QUICK" | "BOT"; body: string; createdAt: string };
type Channel = { channel: string; title: string; count?: number; lastAt?: string | null; last?: { authorName: string; body: string; createdAt: string } | null };

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((p) => /^\p{L}/u.test(p))
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

function Thread({ fetcher, channel }: { fetcher: Fetcher; channel: string }) {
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

  const send = async (body: string, isQuick = false) => {
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await fetcher("/equipe/messages", { method: "POST", body: { channel, body, quick: isQuick } });
      if (!isQuick) setText("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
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
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className="mt-0.5 text-right text-[11px] text-emerald-100">{hhmm(m.createdAt)}</p>
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex items-end gap-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-stone-100 text-[11px] font-semibold text-stone-600">{initials(m.authorName)}</span>
                <div className="max-w-[80%] rounded-2xl rounded-bl-md bg-stone-100 px-3 py-2 text-[15px]">
                  <p className="text-[12px] font-semibold text-stone-600">{m.authorName}</p>
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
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
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={1}
            maxLength={500}
            placeholder={t("Écrire à l'équipe…")}
            aria-label={t("Message")}
            className="min-h-11 flex-1 resize-none rounded-2xl border border-stone-200 bg-surface px-3 py-2.5 text-[15px]"
          />
          <button disabled={busy || !text.trim()} className="h-11 rounded-full bg-emerald-600 px-4 font-semibold text-white disabled:opacity-40">
            {t("Envoyer")}
          </button>
        </form>
        {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
        <p className="mt-2 text-[11px] text-stone-400">{t("N'écrivez pas le numéro ni l'adresse d'un client ici.")}</p>
      </div>
    </section>
  );
}

export function TeamChat({ fetcher, wide = false }: { fetcher: Fetcher; wide?: boolean }) {
  const t = useT();
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [channel, setChannel] = useState("team");
  // Fil d'une course ouvert depuis le tableau « Qui fait quoi » (?fil=order:ZD-1042).
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("fil");
    if (wanted && /^order:[A-Za-z0-9-]{3,32}$/.test(wanted)) setChannel(wanted);
  }, []);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () => fetcher<{ channels: Channel[] }>("/equipe/channels").then((r) => setChannels(r.channels), (e: Error) => setError(e.message));
    load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, [fetcher]);
  if (error) return <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  const base: Channel[] = channels ?? [{ channel: "team", title: "Équipe" }];
  const list = base.some((c) => c.channel === channel) ? base : [...base, { channel, title: `Course ${channel.slice("order:".length)}` }];
  return (
    <div className={wide ? "grid gap-4 lg:grid-cols-[18rem_1fr]" : "space-y-3"}>
      <div className={wide ? `${card} h-fit divide-y divide-stone-100` : "flex gap-2 overflow-x-auto"}>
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
            <span className="font-medium">{c.channel === "team" ? t("Équipe") : c.title}</span>
            {wide && c.last && <span className="mt-0.5 block truncate text-[12px] text-stone-500">{`${c.last.authorName} : ${c.last.body}`}</span>}
            {wide && c.count != null && <span className="mt-0.5 block text-[12px] text-stone-500">{t("{n} message(s)", { n: c.count })}</span>}
          </button>
        ))}
      </div>
      <Thread key={channel} fetcher={fetcher} channel={channel} />
    </div>
  );
}
