"use client";

import { useCallback, useEffect, useState } from "react";
import { card, Skeleton } from "@/app/app/ui";
import { useT } from "@/lib/i18n/client";
import { adaptiveInterval } from "@/lib/realtime";

// Appli d'équipe (31 décembre 2026) : tableau « Qui fait quoi » et statut, partagé par l'appli des livreurs salariés
// (/livreur/equipe, étape 2) et l'admin (/admin/qui-fait-quoi, étape 3).
// Le statut automatique vient des courses (serveur, src/teamPresence.ts) ; le livreur peut choisir pause, recharge,
// panne, bouchon ou fin de service. Jamais de numéro ni d'adresse de client : code, étape, restaurant et zone.

type Tone = "green" | "blue" | "orange" | "red" | "grey" | "purple";
type Status = { status: string; label: string; tone: Tone; source: "AUTO" | "MANUAL"; note: string | null; until: string | null; since: string | null };
type Member = {
  subject: string;
  name: string;
  job: string;
  kind: "DRIVER" | "STAFF";
  status: Status | null;
  order: { code: string; type: string; step: string; from: string | null; to: string | null; since: string | null } | null;
  today: { delivered: number } | null;
};
type Option = { key: string; label: string; tone: Tone; blocksOffers?: boolean; suggested?: boolean };
type Options = { manual: Option[]; pauseMinutes?: number[] };
type Board = {
  counts: { onDuty: number; onCourse: number; available: number; paused: number; problems: number };
  members: Member[];
  // status : statut du membre du bureau (absent du tableau des livreurs) ; canCorrect : corrige un livreur.
  me: { subject: string; status?: Status | null; options: Options; canCorrect?: boolean };
};
export type Fetcher = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
// Options de correction d'un livreur par la répartition (mêmes clés que le serveur).
const DRIVER_OPTIONS: Option[] = [
  { key: "PAUSE", label: "En pause", tone: "orange" },
  { key: "CHARGING", label: "Recharge / batterie", tone: "orange" },
  { key: "BREAKDOWN", label: "Panne", tone: "red" },
  { key: "TRAFFIC", label: "Bouchon / retard", tone: "blue" },
  { key: "END_OF_SHIFT", label: "Fin de service", tone: "grey" },
];
type HistoryEvent = { at: string; kind: string; label: string; byName: string | null };

const DOT: Record<Tone, string> = {
  green: "bg-emerald-500",
  blue: "bg-sky-500",
  orange: "bg-amber-500",
  red: "bg-red-500",
  grey: "bg-stone-300",
  purple: "bg-violet-500",
};
const PILL: Record<Tone, string> = {
  green: "bg-emerald-50 text-emerald-700",
  blue: "bg-sky-50 text-sky-700",
  orange: "bg-amber-50 text-amber-800",
  red: "bg-red-50 text-red-700",
  grey: "bg-stone-100 text-stone-600",
  purple: "bg-violet-50 text-violet-700",
};
const ISSUE: Record<string, string> = {
  RESTAURANT_CLOSED: "Restaurant fermé",
  CUSTOMER_UNREACHABLE: "Client injoignable",
  ADDRESS_NOT_FOUND: "Adresse introuvable",
  WRONG_POINT: "Mauvais point",
  ACCIDENT: "Accident",
  PAYMENT: "Paiement",
  OTHER: "Autre",
};

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
const minutesSince = (iso: string | null) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000)) : null);

function StatusPill({ s }: { s: Status | null }) {
  const t = useT();
  if (!s) return <span className={`rounded-full px-2 py-0.5 text-[12px] ${PILL.grey}`}>{t("Pas de statut")}</span>;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold ${PILL[s.tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[s.tone]}`} />
      {t(s.label)}
      {s.until && <span className="font-normal">{t("· jusqu'à {h}", { h: hhmm(s.until) })}</span>}
    </span>
  );
}

function MemberRow({ m, mine, onOpen }: { m: Member; mine: boolean; onOpen: () => void }) {
  const t = useT();
  const since = minutesSince(m.order?.since ?? null);
  const initials = m.name
    .split(/\s+/)
    .filter((p) => /^\p{L}/u.test(p))
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <li>
      <button onClick={onOpen} className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-stone-50">
        <span className="relative mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full bg-stone-100 text-sm font-semibold text-stone-600">
          {initials}
          <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white ${DOT[m.status?.tone ?? "grey"]}`} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold">
              {m.name}
              {mine && <span className="font-normal text-stone-400"> {t("(moi)")}</span>}
            </span>
            {m.today && <span className="shrink-0 text-[12px] text-stone-500">{t("{n} livrée(s)", { n: m.today.delivered })}</span>}
          </span>
          <span className="block text-[12px] text-stone-500">{t(m.job)}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <StatusPill s={m.status} />
            {m.status?.status === "PROBLEM" && m.status.note && <span className="text-[12px] text-red-700">{t(ISSUE[m.status.note] ?? m.status.note)}</span>}
            {m.status?.source === "MANUAL" && m.status.note && <span className="text-[12px] text-stone-500">{m.status.note}</span>}
          </span>
          {m.order && (
            <span className="mt-1 block text-[13px] text-stone-600">
              <strong className="font-semibold">{m.order.code}</strong>
              {m.order.from && ` · ${m.order.from}`}
              {m.order.to && ` → ${m.order.to}`}
              {since != null && <span className="text-stone-400"> · {t("{n} min", { n: since })}</span>}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function StatusPicker({ fetcher, options, current, onSaved, office }: { fetcher: Fetcher; options: Options; current: Status | null; onSaved: () => void; office: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pause, setPause] = useState(false);
  const send = async (body: { status: string | null; minutes?: number }) => {
    setBusy(true);
    setError(null);
    try {
      await fetcher("/equipe/status", { method: "POST", body });
      setPause(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const manual = current?.source === "MANUAL";
  return (
    <section className={`${card} p-4`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-stone-500">{t("Mon statut")}</p>
        <StatusPill s={current} />
      </div>
      <p className="mt-1 text-[12px] text-stone-500">{office ? t("Dites à l'équipe ce que vous faites.") : manual ? t("Choisi par vous.") : t("Automatique : suit vos courses.")}</p>
      {pause && options.pauseMinutes ? (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {options.pauseMinutes.map((m) => (
            <button key={m} disabled={busy} onClick={() => send({ status: "PAUSE", minutes: m })} className="rounded-xl bg-amber-50 py-2.5 text-sm font-semibold text-amber-900 disabled:opacity-50">
              {t("{n} min", { n: m })}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {[...options.manual].sort((a, b) => Number(Boolean(b.suggested)) - Number(Boolean(a.suggested))).map((o) => (
            <button
              key={o.key}
              disabled={busy}
              onClick={() => (o.key === "PAUSE" && options.pauseMinutes ? setPause(true) : send({ status: o.key }))}
              className={`rounded-full px-3 py-1.5 text-[13px] font-medium disabled:opacity-50 ${current?.status === o.key ? "ring-2 ring-emerald-600" : ""} ${PILL[o.tone]}`}
            >
              {t(o.label)}
            </button>
          ))}
          {manual && (
            <button disabled={busy} onClick={() => send({ status: null })} className="rounded-full bg-emerald-600 px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50">
              {office ? t("Effacer") : t("Je reprends")}
            </button>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}

function HistorySheet({ fetcher, member, canCorrect, onClose, onChanged, messagesHref }: { fetcher: Fetcher; member: Member; canCorrect: boolean; onClose: () => void; onChanged: () => void; messagesHref?: string }) {
  const t = useT();
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    fetcher<{ events: HistoryEvent[] }>(`/equipe/history/${encodeURIComponent(member.subject)}`).then((r) => setEvents(r.events), () => setEvents([]));
  }, [fetcher, member.subject]);
  useEffect(load, [load]);
  // Correction du statut d'un livreur par la répartition ou la direction (nom gardé dans l'historique).
  const correct = async (status: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await fetcher(`/equipe/drivers/${encodeURIComponent(member.subject.slice("driver:".length))}/status`, { method: "POST", body: status === "PAUSE" ? { status, minutes: 30 } : { status } });
      load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const correctable = canCorrect && member.kind === "DRIVER";
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/30" onClick={onClose}>
      <div className="mx-auto max-h-[70vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-stone-200" />
        <p className="text-lg font-semibold">{member.name}</p>
        <div className="mt-1">
          <StatusPill s={member.status} />
        </div>
        {member.order && messagesHref && (
          <a href={`${messagesHref}?fil=${encodeURIComponent(`order:${member.order.code}`)}`} className="mt-3 flex items-center justify-center rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white">
            {t("Écrire à l'équipe sur la course {code}", { code: member.order.code })}
          </a>
        )}
        {correctable && (
          <div className="mt-3 rounded-xl bg-stone-50 p-3">
            <p className="text-[13px] font-medium">{t("Corriger le statut")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {DRIVER_OPTIONS.map((o) => (
                <button key={o.key} disabled={busy} onClick={() => correct(o.key)} className={`rounded-full px-3 py-1.5 text-[13px] font-medium disabled:opacity-50 ${PILL[o.tone]}`}>
                  {t(o.label)}
                </button>
              ))}
              {member.status?.source === "MANUAL" && (
                <button disabled={busy} onClick={() => correct(null)} className="rounded-full bg-emerald-600 px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50">
                  {t("Statut automatique")}
                </button>
              )}
            </div>
            <p className="mt-2 text-[12px] text-stone-500">{t("Votre nom est gardé dans l'historique.")}</p>
            {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
          </div>
        )}
        <p className="mt-3 text-sm text-stone-500">{t("Aujourd'hui")}</p>
        {!events ? (
          <Skeleton rows={2} />
        ) : events.length === 0 ? (
          <p className="mt-3 text-sm text-stone-500">{t("Rien encore aujourd'hui.")}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {events.map((e, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="w-12 shrink-0 tabular-nums text-stone-400">{hhmm(e.at)}</span>
                <span>
                  {t(e.label)}
                  {e.byName && <span className="text-stone-500"> · {t("par {name}", { name: e.byName })}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const FILTERS = [
  { key: "all", label: "Tous" },
  { key: "course", label: "En course" },
  { key: "free", label: "Libres" },
  { key: "office", label: "Bureau" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];
const ON_COURSE = ["TO_PICKUP", "AT_PICKUP", "DELIVERING", "TRAFFIC"];

export function TeamBoard({ fetcher, wide = false, messagesHref }: { fetcher: Fetcher; wide?: boolean; messagesHref?: string }) {
  const t = useT();
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Member | null>(null);
  const load = useCallback(() => fetcher<Board>("/equipe").then(setBoard, (e: Error) => setError(e.message)), [fetcher]);
  useEffect(() => {
    load();
    return adaptiveInterval(load, 15_000, 30_000);
  }, [load]);

  const members = (board?.members ?? []).filter((m) => {
    const s = m.status?.status ?? "";
    if (filter === "course") return m.kind === "DRIVER" && ON_COURSE.includes(s);
    if (filter === "free") return m.kind === "DRIVER" && s === "AVAILABLE";
    if (filter === "office") return m.kind === "STAFF";
    return true;
  });
  const me = board?.members.find((m) => m.subject === board.me.subject) ?? null;
  // Membre du bureau : son statut vient de « me » (le directeur au mot de passe n'est pas dans la liste).
  const office = board ? board.me.status !== undefined : false;
  const myStatus = office ? (board?.me.status ?? null) : (me?.status ?? null);

  return (
    <div>
      <div className={wide ? "grid gap-4 lg:grid-cols-[22rem_1fr]" : "space-y-4"}>
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!board ? (
          !error && <Skeleton rows={3} />
        ) : (
          <>
            <div className="space-y-4">
            <section className="grid grid-cols-4 gap-2 text-center">
              {[
                { n: board.counts.onDuty, label: "En service", tone: "text-stone-900" },
                { n: board.counts.onCourse, label: "En course", tone: "text-sky-700" },
                { n: board.counts.available, label: "Libres", tone: "text-emerald-700" },
                { n: board.counts.problems + board.counts.paused, label: "Pause / souci", tone: "text-amber-700" },
              ].map((c) => (
                <div key={c.label} className={`${card} px-1 py-2.5`}>
                  <p className={`text-[22px] font-bold tabular-nums ${c.tone}`}>{c.n}</p>
                  <p className="text-[11px] leading-tight text-stone-500">{t(c.label)}</p>
                </div>
              ))}
            </section>
            <StatusPicker fetcher={fetcher} options={board.me.options} current={myStatus} onSaved={load} office={office} />
            </div>
            <div className="space-y-4">
            <div className="flex gap-2 overflow-x-auto">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium ${filter === f.key ? "bg-night text-white" : "bg-surface text-stone-600"}`}
                >
                  {t(f.label)}
                </button>
              ))}
            </div>
            <section className={card}>
              {members.length === 0 ? (
                <p className="p-4 text-sm text-stone-500">{t("Personne ici pour l'instant.")}</p>
              ) : (
                <ul className="divide-y divide-stone-100">
                  {members.map((m) => (
                    <MemberRow key={m.subject} m={m} mine={m.subject === board.me.subject} onOpen={() => setOpen(m)} />
                  ))}
                </ul>
              )}
            </section>
            <p className="px-1 text-center text-[12px] text-stone-400">{t("Mis à jour toutes les 15 secondes. Les numéros et adresses des clients ne sont jamais montrés.")}</p>
            </div>
          </>
        )}
      </div>
      {open && <HistorySheet fetcher={fetcher} member={open} canCorrect={Boolean(board?.me.canCorrect)} onClose={() => setOpen(null)} onChanged={load} messagesHref={messagesHref} />}
    </div>
  );
}
