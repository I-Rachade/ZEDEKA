"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/panel/icons";
import { currentLang, dateLocale } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { useLiveRefresh } from "@/lib/live";
import { getRestaurantRole, restaurantAudio, restaurantFetch } from "@/lib/restaurant";
import { micSupported, startRecording, TALKIE_MAX_MS, type Recording } from "@/lib/talkie";

// Talkie de l'équipe (API src/teamVoice.ts, plan validé par Rachade le 30/12/2026) : on garde le doigt sur « Parler »,
// on parle, on relâche ; ou on touche un message rapide. Pour un collègue, la caisse ou toute la salle, aussi les
// montres des serveurs. Marche sur le serveur local, sans Internet. Messages effacés après 12 h.

type Contact = { key: string; name: string; detail: string | null };
type Note = { id: string; at: string; from: { key: string; name: string }; to: { key: string; name: string }; mine: boolean; text: string | null; hasAudio: boolean; durationMs: number };

const when = (iso: string) => new Date(iso).toLocaleTimeString(dateLocale(currentLang()), { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
const HEARD_KEY = "zedeka.talkieHeard";

function heardSet(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(HEARD_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}
function markHeard(id: string) {
  try {
    const list = [...heardSet()].filter((x) => x !== id).slice(-200);
    window.localStorage.setItem(HEARD_KEY, JSON.stringify([...list, id]));
  } catch {
    // stockage indisponible : le message restera marqué « nouveau »
  }
}

export default function TalkiePage() {
  const t = useT();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [quick, setQuick] = useState<string[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [to, setTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [recMs, setRecMs] = useState<number | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [heard, setHeard] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const rec = useRef<Recording | null>(null);
  const startedAt = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const role = typeof window === "undefined" ? "OWNER" : getRestaurantRole();
  const mayEdit = role === "OWNER" || role === "MANAGER";
  const canTalk = typeof window !== "undefined" && micSupported();

  useEffect(() => setHeard(heardSet()), []);
  useEffect(() => {
    restaurantFetch<{ contacts: Contact[]; quick: string[] }>("/talkie/contacts").then(
      (r) => {
        setContacts(r.contacts);
        setQuick(r.quick);
        // Par défaut : la caisse pour un serveur, toute la salle pour les autres, sinon le premier.
        const pref = role === "WAITER" ? "desk" : "salle";
        setTo((cur) => cur ?? (r.contacts.find((c) => c.key === pref) ?? r.contacts[0])?.key ?? null);
      },
      (e: Error) => setError(e.message),
    );
  }, [role]);
  const load = useCallback(() => {
    restaurantFetch<{ notes: Note[] }>("/talkie").then((r) => setNotes(r.notes), () => {});
  }, []);
  useLiveRefresh(load, { every: 5000 });

  const play = useCallback(async (n: Note) => {
    try {
      audio.current?.pause();
      const blob = await restaurantAudio(`/talkie/${encodeURIComponent(n.id)}/audio`);
      const url = URL.createObjectURL(blob);
      const a = new Audio(url);
      audio.current = a;
      setPlaying(n.id);
      a.onended = () => {
        setPlaying(null);
        URL.revokeObjectURL(url);
      };
      markHeard(n.id);
      setHeard(heardSet());
      await a.play();
    } catch (e) {
      setPlaying(null);
      setError((e as Error).message);
    }
  }, []);

  // Nouveau message vocal reçu pendant que la page est ouverte : il se joue tout seul (si le navigateur le permet).
  const lastAuto = useRef<string | null>(null);
  useEffect(() => {
    const fresh = notes.find((n) => !n.mine && n.hasAudio && !heardSet().has(n.id));
    if (!fresh || lastAuto.current === fresh.id || playing || recMs !== null) return;
    if (Date.now() - new Date(fresh.at).getTime() > 60_000) return;
    lastAuto.current = fresh.id;
    void play(fresh);
  }, [notes, play, playing, recMs]);

  const send = useCallback(
    async (body: { text?: string; audio?: string }) => {
      if (!to) return;
      setSending(true);
      setError(null);
      try {
        await restaurantFetch("/talkie", { method: "POST", body: { to, ...body } });
        load();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSending(false);
      }
    },
    [to, load],
  );

  const stop = useCallback(async () => {
    const r = rec.current;
    rec.current = null;
    setRecMs(null);
    if (!r) return;
    const out = await r.stop();
    if (out.ms < 400) return; // simple toucher : rien n'est envoyé
    await send({ audio: out.base64 });
  }, [send]);

  const begin = useCallback(async () => {
    if (rec.current || sending || !to) return;
    setError(null);
    try {
      audio.current?.pause();
      startedAt.current = Date.now();
      setRecMs(0);
      rec.current = await startRecording(() => void stop());
    } catch {
      setRecMs(null);
      setError(t("Micro refusé : autorisez le micro pour cette page, puis réessayez."));
    }
  }, [sending, to, stop, t]);

  useEffect(() => {
    if (recMs === null) return;
    const id = window.setInterval(() => setRecMs(Date.now() - startedAt.current), 200);
    return () => window.clearInterval(id);
  }, [recMs === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveQuick = async () => {
    const messages = draft
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    try {
      const r = await restaurantFetch<{ quick: string[] }>("/talkie/quick", { method: "PUT", body: { messages } });
      setQuick(r.quick);
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const target = contacts.find((c) => c.key === to);

  return (
    <div className="min-h-full bg-stone-50 pb-8">
      <header className="bg-[#0f7a4a] px-5 pb-5 pt-5 text-white">
        <h1 className="text-2xl font-extrabold">{t("Talkie")}</h1>
        <p className="mt-1 text-sm text-white/85">{t("Messages vocaux courts entre l'équipe, aussi sur les montres des serveurs. Effacés après 12 h.")}</p>
      </header>
      <div className="space-y-4 px-4 py-4">
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        <section>
          <h2 className="px-1 pb-2 text-[15px] font-extrabold">{t("Pour")}</h2>
          <div className="flex flex-wrap gap-2">
            {contacts.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setTo(c.key)}
                className={`rounded-full border px-3.5 py-2 text-sm font-bold ${to === c.key ? "border-[#0a6a3f] bg-[#0a6a3f] text-white" : "border-stone-200 bg-white text-stone-700"}`}
              >
                {t(c.name)}
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-4 text-center">
          {canTalk ? (
            <>
              <button
                type="button"
                disabled={!to || sending}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  void begin();
                }}
                onPointerUp={() => void stop()}
                onPointerCancel={() => {
                  rec.current?.cancel();
                  rec.current = null;
                  setRecMs(null);
                }}
                onContextMenu={(e) => e.preventDefault()}
                className={`mx-auto grid h-36 w-36 touch-none select-none place-items-center rounded-full text-white shadow-lg transition ${recMs !== null ? "scale-105 bg-red-600" : "bg-[#0a6a3f]"} disabled:opacity-50`}
                aria-label={t("Maintenir pour parler")}
              >
                <span className="flex flex-col items-center gap-1">
                  <Icon name="mic" className="h-10 w-10" />
                  <span className="text-sm font-bold">{recMs !== null ? `${Math.floor(recMs / 1000)} / ${TALKIE_MAX_MS / 1000} s` : t("Parler")}</span>
                </span>
              </button>
              <p className="mt-3 text-[13px] text-stone-500">
                {recMs !== null ? t("Relâchez pour envoyer à {name}", { name: t(target?.name ?? "") }) : t("Gardez le doigt appuyé pendant que vous parlez (15 s au plus).")}
              </p>
            </>
          ) : (
            <p className="text-[13px] text-amber-800">{t("Le micro n'est pas disponible sur cet écran. Les messages rapides marchent quand même.")}</p>
          )}
        </section>

        <section>
          <div className="flex items-center justify-between px-1 pb-2">
            <h2 className="text-[15px] font-extrabold">{t("Messages rapides")}</h2>
            {mayEdit && !editing && (
              <button type="button" onClick={() => (setDraft(quick.join("\n")), setEditing(true))} className="text-sm font-bold text-[#0a6a3f]">
                {t("Modifier")}
              </button>
            )}
          </div>
          {editing ? (
            <div className="space-y-2 rounded-2xl border border-stone-200 bg-white p-3">
              <p className="text-[12.5px] text-stone-500">{t("Un message par ligne, 8 au plus, 40 caractères chacun.")}</p>
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={8} className="w-full rounded-xl border border-stone-200 p-2 text-sm" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditing(false)} className="rounded-xl px-3 py-2 text-sm font-bold text-stone-600">
                  {t("Annuler")}
                </button>
                <button type="button" onClick={() => void saveQuick()} className="rounded-xl bg-[#0a6a3f] px-4 py-2 text-sm font-bold text-white">
                  {t("Enregistrer")}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {quick.map((q) => (
                <button key={q} type="button" disabled={!to || sending} onClick={() => void send({ text: q })} className="rounded-xl border border-stone-200 bg-white px-3 py-3 text-left text-sm font-bold disabled:opacity-50">
                  {q}
                </button>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2 className="px-1 pb-2 text-[15px] font-extrabold">{t("Derniers messages")}</h2>
          {notes.length === 0 && <p className="px-1 text-[13px] text-stone-500">{t("Aucun message pour le moment.")}</p>}
          <div className="space-y-2">
            {notes.map((n) => {
              const fresh = !n.mine && n.hasAudio && !heard.has(n.id);
              return (
                <div key={n.id} className={`flex items-center gap-3 rounded-2xl border bg-white px-4 py-3 ${fresh ? "border-[#0a6a3f]" : "border-stone-200"}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] text-stone-500">
                      {n.mine ? t("Vous → {name}", { name: t(n.to.name) }) : `${n.from.name} → ${t(n.to.name)}`} · {when(n.at)}
                    </p>
                    <p className="font-bold">{n.text ?? t("Message vocal · {s} s", { s: Math.max(1, Math.round(n.durationMs / 1000)) })}</p>
                  </div>
                  {n.hasAudio && (
                    <button type="button" onClick={() => void play(n)} aria-label={t("Écouter")} className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-white ${playing === n.id ? "bg-red-600" : "bg-[#0a6a3f]"}`}>
                      <Icon name={playing === n.id ? "mic" : "play"} className="h-5 w-5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
