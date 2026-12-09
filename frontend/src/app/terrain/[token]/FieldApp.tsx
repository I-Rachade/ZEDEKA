"use client";

// i18n-ignore-file : outil interne des prospecteurs de Zedeka à Lomé, en français seulement.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import MapPicker from "@/components/MapPicker";
import { card, input, primary, secondary } from "@/app/app/ui";
import { Icon } from "@/components/panel/icons";
import { whatsappLink } from "@/lib/admin";

// Application du prospecteur, ouverte depuis son lien : check-in du jour (nom et prénom), fiche de chaque commerce visité (structure, responsable,
// numéro, domaine, position, horaires), envoyée avec la position GPS du prospecteur (carte de la prospection), puis création du compte restaurant ou marchand si le responsable est d'accord.

type AccountType = "RESTAURANT" | "MERCHANT" | null;
type Domain = { key: string; label: string; kind: string; account: AccountType };
type Slot = { day: number; open: string; close: string };
type Interest = "YES" | "LATER" | "NO";
type Lead = {
  id: string;
  name: string;
  contact: string | null;
  phone: string | null;
  area: string | null;
  landmark: string | null;
  kind: string;
  category: string | null;
  latitude: number | null;
  longitude: number | null;
  locationAccuracy: number | null;
  openingHours: Slot[] | null;
  interest: Interest | null;
  status: string;
  note: string | null;
  nextAction: string | null;
  accountCreatedAt: string | null;
  createdAt: string;
  account: AccountType;
};
type Checkin = { id: string; firstName: string; lastName: string };
type Mission = {
  id: string;
  title: string;
  area: string | null;
  latitude: number;
  longitude: number;
  plannedFor: string;
  note: string | null;
  state: "PLANNED" | "DONE" | "MISSED";
  doneDistance: number | null;
  leads: number;
};
type Data = { name: string; checkin: Checkin | null; missions: Mission[]; domains: Domain[]; leads: Lead[] };
type Gps = { latitude: number; longitude: number; accuracy: number };
type Draft = {
  name: string;
  contact: string;
  phone: string;
  category: string;
  area: string;
  landmark: string;
  latitude: number | null;
  longitude: number | null;
  locationAccuracy: number | null;
  hours: Record<number, { on: boolean; open: string; close: string }>;
  interest: Interest;
  note: string;
  nextAction: string;
};

// Lundi en premier ; 0 = dimanche, comme les horaires des restaurants.
const DAYS: [number, string][] = [
  [1, "Lundi"],
  [2, "Mardi"],
  [3, "Mercredi"],
  [4, "Jeudi"],
  [5, "Vendredi"],
  [6, "Samedi"],
  [0, "Dimanche"],
];
// Heures proposées, par demi-heure (un créneau qui passe minuit, ex. 18:00 à 02:00, est accepté).
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const GROUPS: [string, (d: Domain) => boolean][] = [
  ["Restauration", (d) => d.kind === "RESTAURANT"],
  ["Boutiques et commerces", (d) => d.kind === "SHOP"],
  ["Autres", (d) => d.kind !== "RESTAURANT" && d.kind !== "SHOP"],
];
const INTEREST: Record<Interest, string> = { YES: "Veut être sur Zedeka", LATER: "À rappeler", NO: "Pas intéressé" };
const ACCOUNT_LABEL = { RESTAURANT: "compte restaurant", MERCHANT: "compte marchand" } as const;

const emptyHours = () => Object.fromEntries(DAYS.map(([d]) => [d, { on: false, open: "08:00", close: "20:00" }])) as Draft["hours"];
const emptyDraft = (): Draft => ({
  name: "",
  contact: "",
  phone: "",
  category: "",
  area: "",
  landmark: "",
  latitude: null,
  longitude: null,
  locationAccuracy: null,
  hours: emptyHours(),
  interest: "YES",
  note: "",
  nextAction: "",
});
function draftOf(l: Lead): Draft {
  const hours = emptyHours();
  for (const s of l.openingHours ?? []) hours[s.day] = { on: true, open: s.open, close: s.close };
  return {
    name: l.name,
    contact: l.contact ?? "",
    phone: (l.phone ?? "").replace(/^\+228/, ""),
    category: l.category ?? "",
    area: l.area ?? "",
    landmark: l.landmark ?? "",
    latitude: l.latitude,
    longitude: l.longitude,
    locationAccuracy: l.locationAccuracy,
    hours,
    interest: l.interest ?? "YES",
    note: l.note ?? "",
    nextAction: l.nextAction ?? "",
  };
}
const hoursText = (slots: Slot[] | null) => {
  if (!slots?.length) return "Horaires non relevés";
  return DAYS.filter(([d]) => slots.some((s) => s.day === d))
    .map(([d, label]) => `${label.slice(0, 3)} ${slots.filter((s) => s.day === d).map((s) => `${s.open}–${s.close}`).join(", ")}`)
    .join(" · ");
};
const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
const today = (iso: string) => new Date(iso).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10);

// Position du téléphone. Les erreurs du navigateur sont traduites en cas simples pour le prospecteur.
type GeoFail = "denied" | "off" | "slow" | "unsupported";
const GEO_TEXT: Record<GeoFail, { title: string; text: string }> = {
  denied: { title: "Localisation refusée", text: "Le navigateur n'a pas le droit d'utiliser votre position. Autorisez-la, puis touchez « Réessayer »." },
  off: { title: "Position introuvable", text: "La localisation (GPS) du téléphone semble éteinte. Activez « Position » dans les réglages rapides, puis touchez « Réessayer »." },
  slow: { title: "Recherche trop longue", text: "Le GPS met du temps à vous trouver. Placez-vous dehors, loin des murs, puis touchez « Réessayer »." },
  unsupported: { title: "Position impossible", text: "Ce navigateur ne donne pas la position. Ouvrez le lien dans Chrome (Android) ou Safari (iPhone)." },
};
class GeoError extends Error {
  constructor(public kind: GeoFail) {
    super(`${GEO_TEXT[kind].title}. ${GEO_TEXT[kind].text}`);
  }
}
function readPosition(highAccuracy: boolean, timeout: number): Promise<Gps> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new GeoError(e.code === e.PERMISSION_DENIED ? "denied" : e.code === e.TIMEOUT ? "slow" : "off")),
      { enableHighAccuracy: highAccuracy, timeout, maximumAge: 60_000 },
    ),
  );
}
// GPS précis d'abord ; s'il ne répond pas, position réseau (moins précise mais rapide). Un refus n'est pas réessayé.
async function currentPosition(): Promise<Gps> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) throw new GeoError("unsupported");
  try {
    return await readPosition(true, 15_000);
  } catch (e) {
    if ((e as GeoError).kind === "denied") throw e;
    return readPosition(false, 20_000);
  }
}

// Pour l'envoi : la position si le téléphone la donne, sinon rien (la fiche part quand même).
const maybePosition = () => currentPosition().catch(() => null);

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error ?? "Problème de connexion. Réessayez."), { status: res.status });
  return json as T;
}

export default function FieldApp({ token }: { token: string }) {
  const base = `/api/terrain/${encodeURIComponent(token)}`;
  const draftKey = `zedeka-terrain-${token}`;
  const checkinKey = `zedeka-terrain-checkin-${token}`;
  const [data, setData] = useState<Data | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // null : question pas encore réglée ; true : position autorisée ; false : on continue sans.
  const [located, setLocated] = useState<boolean | null>(null);
  const onLocated = useCallback((ok: boolean) => setLocated(ok), []);
  const [view, setView] = useState<{ mode: "list" } | { mode: "form"; lead: Lead | null; mission?: Mission | null } | { mode: "account"; lead: Lead } | { mode: "done"; lead: Lead; message: string }>({ mode: "list" });

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const kept = localStorage.getItem(checkinKey);
      setData(await call<Data>(kept ? `${base}?checkin=${encodeURIComponent(kept)}` : base));
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404 || status === 410) setGone((e as Error).message);
      else setLoadError("Pas de connexion. Vérifiez le réseau et réessayez.");
    }
  }, [base, checkinKey]);
  useEffect(() => {
    void load();
  }, [load]);
  // Nouvel écran : on revient en haut de la page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  if (gone)
    return (
      <Page>
        <div className={`${card} p-6 text-center`}>
          <p className="text-lg font-semibold">Lien fermé</p>
          <p className="mt-2 text-stone-600">{gone}</p>
        </div>
      </Page>
    );
  if (!data)
    return (
      <Page>
        {loadError ? (
          <div className="py-16 text-center">
            <p className="text-stone-600">{loadError}</p>
            <button className={`${secondary} mt-4`} onClick={() => void load()}>
              Réessayer
            </button>
          </div>
        ) : (
          <p className="py-16 text-center text-stone-500">Chargement…</p>
        )}
      </Page>
    );

  // Dès l'ouverture : le navigateur demande l'autorisation de localisation. On peut continuer sans.
  if (located === null)
    return (
      <Page>
        <LocationGate onReady={onLocated} />
      </Page>
    );

  const checkin = data.checkin;
  if (!checkin)
    return (
      <Page>
        <CheckinForm
          linkName={data.name}
          onDone={async (body) => {
            const c = await call<Checkin>(`${base}/checkin`, "POST", body);
            localStorage.setItem(checkinKey, c.id);
            setData((d) => d && { ...d, checkin: c });
          }}
        />
      </Page>
    );
  const redoCheckin = () => {
    localStorage.removeItem(checkinKey);
    setData((d) => d && { ...d, checkin: null });
  };

  const saved = (lead: Lead) => {
    setData((d) => d && { ...d, leads: [lead, ...d.leads.filter((l) => l.id !== lead.id)] });
    localStorage.removeItem(draftKey);
    setView(lead.interest === "YES" && lead.account && !lead.accountCreatedAt ? { mode: "account", lead } : { mode: "list" });
  };

  if (view.mode === "form")
    return (
      <Page>
        <LeadForm
          domains={data.domains}
          lead={view.lead}
          mission={view.mission ?? null}
          draftKey={view.lead ? null : draftKey}
          onCancel={() => setView({ mode: "list" })}
          onSave={async (body) => {
            if (view.lead) return saved(await call<Lead>(`${base}/leads/${view.lead.id}`, "PATCH", body));
            // Nouvelle fiche : envoyée avec la position du prospecteur à cet instant, si le téléphone la donne.
            const agent = await maybePosition();
            saved(await call<Lead>(`${base}/leads`, "POST", { ...(body as object), checkinId: checkin.id, agent, missionId: view.mission?.id ?? null }));
            if (view.mission) void load();
          }}
        />
      </Page>
    );
  if (view.mode === "account")
    return (
      <Page>
        <AccountForm
          lead={view.lead}
          onCancel={() => setView({ mode: "list" })}
          onCreate={async (body) => {
            const r = await call<{ welcomeMessage: string }>(`${base}/leads/${view.lead.id}/account`, "POST", body);
            const lead = { ...view.lead, accountCreatedAt: new Date().toISOString() };
            setData((d) => d && { ...d, leads: d.leads.map((l) => (l.id === lead.id ? lead : l)) });
            setView({ mode: "done", lead, message: r.welcomeMessage });
          }}
        />
      </Page>
    );
  if (view.mode === "done") return <Page><Done lead={view.lead} message={view.message} onBack={() => setView({ mode: "list" })} /></Page>;

  const todays = data.leads.filter((l) => today(l.createdAt));
  return (
    <Page>
      <div className="mb-4">
        <p className="text-sm text-stone-500">Prospection Zedeka</p>
        <h1 className="text-2xl font-bold">Bonjour {checkin.firstName}</h1>
        <p className="text-sm text-stone-500">
          Check-in : {checkin.firstName} {checkin.lastName} ·{" "}
          <button className="text-emerald-700 underline" onClick={redoCheckin}>
            Pas vous ?
          </button>
        </p>
        <p className="text-stone-600">
          {todays.length} visite{todays.length > 1 ? "s" : ""} aujourd&apos;hui · {data.leads.filter((l) => l.accountCreatedAt).length} compte(s) créé(s) au total
        </p>
      </div>
      {located === false && (
        <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          Localisation désactivée : vos fiches partent sans position.{" "}
          <button className="font-semibold underline" onClick={() => setLocated(null)}>
            Activer
          </button>
        </p>
      )}
      <button className={primary} onClick={() => setView({ mode: "form", lead: null })}>
        <Icon name="plus" className="h-5 w-5" /> Nouvelle visite
      </button>
      {data.missions.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 font-semibold">Prospections prévues</h2>
          <ul className="space-y-2">
            {data.missions.map((m) => (
              <MissionCard
                key={m.id}
                mission={m}
                onNewLead={() => setView({ mode: "form", lead: null, mission: m })}
                onDone={async (note) => {
                  const agent = await maybePosition();
                  await call(`${base}/missions/${m.id}/done`, "POST", { checkinId: checkin.id, agent, note });
                  await load();
                }}
              />
            ))}
          </ul>
        </>
      )}
      <h2 className="mt-6 mb-2 font-semibold">Mes fiches</h2>
      {data.leads.length === 0 ? (
        <p className="text-stone-500">Aucune fiche pour l&apos;instant.</p>
      ) : (
        <ul className="space-y-2">
          {data.leads.map((l) => (
            <li key={l.id} className={`${card} p-3`}>
              <button className="w-full text-left" onClick={() => setView({ mode: "form", lead: l })}>
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{l.name}</p>
                  <Badge lead={l} />
                </div>
                <p className="text-sm text-stone-600">
                  {[data.domains.find((d) => d.key === l.category)?.label, l.contact, l.phone, l.area].filter(Boolean).join(" · ")}
                </p>
                <p className="text-xs text-stone-500">
                  {new Date(l.createdAt).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}
                  {l.latitude == null ? " · sans position" : ""}
                </p>
                <p className="text-xs text-stone-500">{hoursText(l.openingHours)}</p>
              </button>
              {l.interest === "YES" && l.account && !l.accountCreatedAt && (
                <button className={`${secondary} mt-2 !py-2 text-[15px]`} onClick={() => setView({ mode: "account", lead: l })}>
                  Créer le {ACCOUNT_LABEL[l.account]}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

const dayLabel = (iso: string) => {
  const day = iso.slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  if (day === today) return "Aujourd'hui";
  if (day === tomorrow) return "Demain";
  return new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
};

function MissionCard({ mission: m, onNewLead, onDone }: { mission: Mission; onNewLead: () => void; onDone: (note: string) => Promise<void> }) {
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = m.state === "DONE";
  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDone(note);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <li className={`${card} space-y-2 p-3 ${m.state === "MISSED" ? "ring-2 ring-amber-300" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{m.title}</p>
          <p className="text-sm text-stone-600">{[dayLabel(m.plannedFor), m.area].filter(Boolean).join(" · ")}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${done ? "bg-emerald-100 text-emerald-800" : m.state === "MISSED" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}
        >
          {done ? "Faite" : m.state === "MISSED" ? "En retard" : "Prévue"}
        </span>
      </div>
      {m.note && <p className="whitespace-pre-line text-sm text-stone-700">{m.note}</p>}
      <p className="text-xs text-stone-500">
        {m.leads} fiche{m.leads > 1 ? "s" : ""} pour cette mission
        {done && m.doneDistance != null ? ` · terminée à ${m.doneDistance} m du lieu prévu` : ""}
      </p>
      {!done && (
        <div className="grid grid-cols-2 gap-2">
          <a
            className={`${secondary} !py-2 text-[15px]`}
            href={`https://www.google.com/maps/dir/?api=1&destination=${m.latitude},${m.longitude}`}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="map" className="h-4 w-4" /> Itinéraire
          </a>
          <button className={`${secondary} !py-2 text-[15px]`} onClick={onNewLead}>
            <Icon name="plus" className="h-4 w-4" /> Fiche ici
          </button>
          {closing ? (
            <div className="col-span-2 space-y-2">
              <textarea className={input} rows={2} maxLength={500} placeholder="Compte rendu (facultatif)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className={`${primary} !py-3`} disabled={busy} onClick={finish}>
                {busy ? "Position…" : "Je suis sur place : terminer"}
              </button>
            </div>
          ) : (
            <button className="col-span-2 py-1 text-sm font-medium text-emerald-700 underline" onClick={() => setClosing(true)}>
              Mission terminée
            </button>
          )}
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </li>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto min-h-dvh max-w-lg bg-stone-50 px-4 pt-6 pb-16">{children}</main>;
}

function Badge({ lead }: { lead: Lead }) {
  const [text, tone] = lead.accountCreatedAt
    ? ["Compte créé", "bg-emerald-100 text-emerald-800"]
    : lead.interest === "NO"
      ? ["Pas intéressé", "bg-stone-200 text-stone-700"]
      : lead.interest === "LATER"
        ? ["À rappeler", "bg-amber-100 text-amber-800"]
        : lead.account
          ? ["Compte à créer", "bg-sky-100 text-sky-800"]
          : ["Intéressé", "bg-sky-100 text-sky-800"];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{text}</span>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={`${card} space-y-2 p-4`}>
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function LeadForm({
  domains,
  lead,
  mission,
  draftKey,
  onSave,
  onCancel,
}: {
  domains: Domain[];
  lead: Lead | null;
  mission: Mission | null;
  draftKey: string | null;
  onSave: (body: unknown) => Promise<void>;
  onCancel: () => void;
}) {
  const [d, setD] = useState<Draft>(() => {
    if (lead) return draftOf(lead);
    if (mission) return { ...emptyDraft(), area: mission.area ?? "" };
    try {
      const kept = draftKey && localStorage.getItem(draftKey);
      if (kept) return { ...emptyDraft(), ...JSON.parse(kept) };
    } catch {
      // brouillon illisible : fiche vide
    }
    return emptyDraft();
  });
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [map, setMap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  // Brouillon gardé sur le téléphone : une coupure de réseau ou un appel ne fait rien perdre.
  useEffect(() => {
    // Sans la position : elle n'est pas gardée en clair sur le téléphone, le prospecteur la reprend sur place.
    if (!draftKey) return;
    localStorage.setItem(draftKey, JSON.stringify({ ...d, latitude: null, longitude: null, locationAccuracy: null }));
  }, [d, draftKey]);
  const locked = !!lead?.accountCreatedAt;

  const locate = async () => {
    setLocError(null);
    setLocating(true);
    try {
      const p = await currentPosition();
      set({ latitude: p.latitude, longitude: p.longitude, locationAccuracy: p.accuracy });
    } catch (e) {
      setLocError(`${(e as Error).message} Vous pouvez aussi placer le point sur la carte.`);
    } finally {
      setLocating(false);
    }
  };
  const preset = (days: number[], open: string, close: string) =>
    set({ hours: Object.fromEntries(DAYS.map(([day]) => [day, { on: days.includes(day), open, close }])) as Draft["hours"] });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const slots = DAYS.filter(([day]) => d.hours[day].on).map(([day]) => ({ day, open: d.hours[day].open, close: d.hours[day].close }));
    try {
      await onSave({
        name: d.name,
        contact: d.contact,
        phone: d.phone,
        category: d.category,
        area: d.area,
        landmark: d.landmark,
        latitude: d.latitude,
        longitude: d.longitude,
        locationAccuracy: d.locationAccuracy,
        openingHours: slots,
        interest: d.interest,
        note: d.note,
        nextAction: d.nextAction,
      });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const domain = domains.find((x) => x.key === d.category);
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{lead ? "Modifier la fiche" : "Nouvelle visite"}</h1>
        <button type="button" onClick={onCancel} className="text-emerald-700">
          Retour
        </button>
      </div>
      {mission && <p className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900">Mission : {mission.title}</p>}

      <Section title="La structure">
        <input className={input} required minLength={2} maxLength={120} placeholder="Nom de la structure" value={d.name} onChange={(e) => set({ name: e.target.value })} />
        <select className={input} required value={d.category} disabled={locked} onChange={(e) => set({ category: e.target.value })} aria-label="Domaine">
          <option value="">Domaine d&apos;activité…</option>
          {GROUPS.map(([label, test]) => (
            <optgroup key={label} label={label}>
              {domains.filter(test).map((x) => (
                <option key={x.key} value={x.key}>
                  {x.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Section>

      <Section title="Le responsable">
        <input className={input} maxLength={120} placeholder="Nom du responsable" value={d.contact} onChange={(e) => set({ contact: e.target.value })} />
        <div className="flex items-center gap-2">
          <span className="rounded-xl bg-stone-100 px-3 py-3 text-stone-600">+228</span>
          <input
            className={input}
            required
            disabled={locked}
            type="tel"
            inputMode="tel"
            placeholder="Numéro (8 chiffres)"
            value={d.phone}
            onChange={(e) => set({ phone: e.target.value })}
          />
        </div>
      </Section>

      <Section title="Emplacement">
        {d.latitude != null && d.longitude != null ? (
          <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
            <p className="font-medium">
              <Icon name="pin" className="mr-1 inline h-4 w-4" />
              Position enregistrée{d.locationAccuracy != null ? ` (à ${Math.round(d.locationAccuracy)} m près)` : " (placée sur la carte)"}
            </p>
            {d.locationAccuracy != null && d.locationAccuracy > 100 && <p className="mt-1 text-amber-800">Signal faible : réessayez dehors, ou ajustez sur la carte.</p>}
            <a href={mapsLink(d.latitude, d.longitude)} target="_blank" rel="noreferrer" className="underline">
              Voir sur la carte
            </a>
          </div>
        ) : (
          <p className="text-sm text-stone-600">Prenez la position devant l&apos;entrée du commerce.</p>
        )}
        <button type="button" className={secondary} onClick={() => void locate()} disabled={locating}>
          {locating ? "Recherche de la position…" : d.latitude != null ? "Reprendre la position" : "Je suis sur place : prendre la position"}
        </button>
        <button type="button" className="w-full py-2 text-sm text-emerald-700 underline" onClick={() => setMap(true)}>
          Placer ou ajuster sur la carte
        </button>
        {locError && <p className="text-sm text-red-700">{locError}</p>}
        <input className={input} maxLength={80} placeholder="Quartier (ex. Bè, Tokoin)" value={d.area} onChange={(e) => set({ area: e.target.value })} />
        <input className={input} maxLength={200} placeholder="Repère (ex. face à la pharmacie)" value={d.landmark} onChange={(e) => set({ landmark: e.target.value })} />
      </Section>

      <Section title="Horaires d'ouverture">
        <div className="flex flex-wrap gap-2 text-sm">
          <button type="button" className="rounded-full bg-stone-100 px-3 py-1" onClick={() => preset([1, 2, 3, 4, 5, 6], "08:00", "20:00")}>
            Lun–Sam 8 h–20 h
          </button>
          <button type="button" className="rounded-full bg-stone-100 px-3 py-1" onClick={() => preset([0, 1, 2, 3, 4, 5, 6], "08:00", "22:00")}>
            Tous les jours 8 h–22 h
          </button>
          <button type="button" className="rounded-full bg-stone-100 px-3 py-1" onClick={() => preset([], "08:00", "20:00")}>
            Effacer
          </button>
        </div>
        <ul className="space-y-1">
          {DAYS.map(([day, label]) => {
            const h = d.hours[day];
            const put = (p: Partial<typeof h>) => set({ hours: { ...d.hours, [day]: { ...h, ...p } } });
            return (
              <li key={day} className="flex items-center gap-1.5 text-sm">
                <label className="flex w-[6.5rem] shrink-0 items-center gap-2">
                  <input type="checkbox" checked={h.on} onChange={(e) => put({ on: e.target.checked })} className="h-5 w-5 accent-emerald-600" />
                  {label}
                </label>
                {h.on ? (
                  <>
                    <select value={h.open} onChange={(e) => put({ open: e.target.value })} className="rounded-lg bg-stone-100 px-2 py-1.5" aria-label={`Ouverture ${label}`}>
                      {TIMES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                    <span>à</span>
                    <select value={h.close} onChange={(e) => put({ close: e.target.value })} className="rounded-lg bg-stone-100 px-2 py-1.5" aria-label={`Fermeture ${label}`}>
                      {TIMES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </>
                ) : (
                  <span className="text-stone-400">Fermé</span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-stone-500">Aucun jour coché : horaires non relevés.</p>
      </Section>

      <Section title="Intérêt pour Zedeka">
        <div className="grid gap-2">
          {(Object.keys(INTEREST) as Interest[]).map((k) => (
            <label key={k} className={`flex items-center gap-3 rounded-xl px-3 py-3 ${d.interest === k ? "bg-emerald-50 ring-2 ring-emerald-600/40" : "bg-stone-100"}`}>
              <input type="radio" name="interest" checked={d.interest === k} onChange={() => set({ interest: k })} className="h-5 w-5 accent-emerald-600" />
              {INTEREST[k]}
            </label>
          ))}
        </div>
        {d.interest === "YES" && domain?.account && !locked && (
          <p className="text-sm text-stone-600">Après l&apos;enregistrement, vous pourrez créer son {ACCOUNT_LABEL[domain.account]} tout de suite.</p>
        )}
        {d.interest === "LATER" && <input className={input} maxLength={200} placeholder="Quand rappeler ? (ex. jeudi matin)" value={d.nextAction} onChange={(e) => set({ nextAction: e.target.value })} />}
        <textarea className={input} rows={3} maxLength={1000} placeholder="Remarques (besoins, objections, formule proposée)" value={d.note} onChange={(e) => set({ note: e.target.value })} />
      </Section>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <button className={primary} disabled={busy}>
        {busy ? "Enregistrement…" : "Enregistrer la fiche"}
      </button>
      {!lead && <p className="text-center text-xs text-stone-500">Votre position GPS est envoyée avec la fiche.</p>}
      {map && (
        <MapPicker
          title="Position du commerce"
          initial={d.latitude != null && d.longitude != null ? { latitude: d.latitude, longitude: d.longitude } : null}
          onPick={(p) => {
            set({ latitude: p.latitude, longitude: p.longitude, locationAccuracy: null });
            setMap(false);
          }}
          onClose={() => setMap(false)}
        />
      )}
    </form>
  );
}

function LocationGate({ onReady }: { onReady: (ok: boolean) => void }) {
  const [state, setState] = useState<"asking" | GeoFail>("asking");
  const ask = useCallback(async () => {
    setState("asking");
    try {
      await currentPosition();
      onReady(true);
    } catch (e) {
      setState(e instanceof GeoError ? e.kind : "off");
    }
  }, [onReady]);
  // Demande immédiate : le navigateur affiche sa fenêtre « Autoriser la position ».
  useEffect(() => {
    void ask();
  }, [ask]);
  // Si l'autorisation est donnée dans les réglages du site, on repart tout seul.
  useEffect(() => {
    let status: PermissionStatus | null = null;
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((s) => {
        status = s;
        s.onchange = () => {
          if (s.state === "granted") void ask();
        };
      })
      .catch(() => {});
    return () => {
      if (status) status.onchange = null;
    };
  }, [ask]);

  const fail = state === "asking" ? null : GEO_TEXT[state];
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm text-stone-500">Prospection Zedeka</p>
        <h1 className="text-2xl font-bold">{fail ? fail.title : "Autorisez la localisation"}</h1>
        <p className="text-stone-600">
          {fail ? fail.text : "Le navigateur va vous demander d'utiliser votre position. Touchez « Autoriser ». Elle est envoyée au check-in et avec chaque fiche."}
        </p>
      </div>
      <button className={primary} disabled={state === "asking"} onClick={() => void ask()}>
        <Icon name="pin" className="mr-1 inline h-5 w-5" />
        {state === "asking" ? "Recherche de votre position…" : "Réessayer"}
      </button>
      {state !== "asking" && (
        <button className={secondary} onClick={() => onReady(false)}>
          Continuer sans localisation
        </button>
      )}
      {state !== "asking" && <p className="text-sm text-stone-500">Sans localisation, vos fiches partent sans position : on ne saura pas quel quartier a été prospecté.</p>}
      {(state === "denied" || state === "off") && (
        <div className={`${card} space-y-3 p-4 text-sm text-stone-700`}>
          <div>
            <p className="font-semibold">Android (Chrome)</p>
            <ol className="ml-5 list-decimal">
              <li>Tirez le haut de l&apos;écran et activez « Position ».</li>
              <li>Touchez le cadenas ou l&apos;icône à gauche de l&apos;adresse du site.</li>
              <li>Autorisations, puis Position : « Autoriser ».</li>
              <li>Revenez ici et touchez « Réessayer ».</li>
            </ol>
          </div>
          <div>
            <p className="font-semibold">iPhone (Safari)</p>
            <ol className="ml-5 list-decimal">
              <li>Réglages, Confidentialité et sécurité, Service de localisation : activé.</li>
              <li>Plus bas dans la même page : Safari (Sites web Safari), « Lorsque l&apos;app est active ».</li>
              <li>Dans Safari, touchez « aA » à côté de l&apos;adresse, Réglages du site web, Position : « Autoriser ».</li>
              <li>Revenez ici et touchez « Réessayer ».</li>
            </ol>
          </div>
          <p>
            Lien ouvert depuis WhatsApp ? Ouvrez-le dans Chrome ou Safari (menu ⋮ ou bouton de partage, « Ouvrir dans le navigateur »).
          </p>
        </div>
      )}
    </div>
  );
}

function CheckinForm({ linkName, onDone }: { linkName: string; onDone: (body: unknown) => Promise<void> }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const at = await maybePosition();
      await onDone({ firstName, lastName, ...(at ?? {}) });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <p className="text-sm text-stone-500">Prospection Zedeka · {linkName}</p>
        <h1 className="text-2xl font-bold">Check-in</h1>
        <p className="text-stone-600">Avant de commencer, indiquez qui vous êtes. Le check-in vaut pour la journée.</p>
      </div>
      <Section title="Vous">
        <input className={input} required minLength={2} maxLength={60} autoComplete="given-name" placeholder="Prénom" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
        <input className={input} required minLength={2} maxLength={60} autoComplete="family-name" placeholder="Nom" value={lastName} onChange={(e) => setLastName(e.target.value)} />
        <p className="text-sm text-stone-600">
          <Icon name="pin" className="mr-1 inline h-4 w-4" />
          Si la localisation est autorisée, votre position est envoyée au check-in et avec chaque fiche. Elle sert à savoir quels quartiers ont été prospectés, et par qui. Elle n&apos;est pas suivie entre deux fiches.
        </p>
      </Section>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <button className={primary} disabled={busy}>
        {busy ? "Envoi…" : "Commencer"}
      </button>
    </form>
  );
}

function AccountForm({ lead, onCreate, onCancel }: { lead: Lead; onCreate: (body: unknown) => Promise<void>; onCancel: () => void }) {
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = lead.account ? ACCOUNT_LABEL[lead.account] : "compte";
  const mismatch = pin2.length === 4 && pin !== pin2;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin !== pin2) return setError("Les deux codes PIN ne sont pas les mêmes.");
    setBusy(true);
    setError(null);
    try {
      await onCreate({ pin, acceptTerms: terms });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Créer le {label}</h1>
        <button type="button" onClick={onCancel} className="text-emerald-700">
          Plus tard
        </button>
      </div>
      <Section title={lead.name}>
        <p className="text-sm text-stone-700">
          Numéro de connexion : <strong>{lead.phone}</strong>
        </p>
        {lead.account === "RESTAURANT" ? (
          <p className="text-sm text-stone-600">
            Le restaurant aura son espace pour recevoir ses commandes. Il reste masqué aux clients jusqu&apos;à ce que l&apos;équipe Zedeka ajoute sa carte (plats et prix) avec lui.
          </p>
        ) : (
          <p className="text-sm text-stone-600">Le commerce aura l&apos;appli marchand : envoi de colis à ses clients et, s&apos;il le veut, sa boutique en ligne sur Zedeka.</p>
        )}
      </Section>
      <Section title="Code PIN du responsable">
        <p className="text-sm text-stone-600">Donnez votre téléphone au responsable : il choisit lui-même son code à 4 chiffres. Ne le notez nulle part.</p>
        <input className={input} type="password" inputMode="numeric" autoComplete="off" pattern="\d{4}" maxLength={4} required placeholder="Code PIN (4 chiffres)" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        <input className={input} type="password" inputMode="numeric" autoComplete="off" pattern="\d{4}" maxLength={4} required placeholder="Retapez le code PIN" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ""))} />
        {mismatch && <p className="text-sm text-red-700">Les deux codes ne sont pas les mêmes.</p>}
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required className="mt-0.5 h-5 w-5 accent-emerald-600" />
          <span>
            Le responsable a lu et accepte les{" "}
            <Link href="/conditions-partenaires" target="_blank" className="text-emerald-700 underline">
              conditions des partenaires Zedeka
            </Link>
            .
          </span>
        </label>
      </Section>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <button className={primary} disabled={busy || pin.length !== 4 || mismatch || !terms}>
        {busy ? "Création…" : `Créer le ${label}`}
      </button>
    </form>
  );
}

function Done({ lead, message, onBack }: { lead: Lead; message: string; onBack: () => void }) {
  const [sent, setSent] = useState(false);
  return (
    <div className="space-y-3">
      <div className={`${card} p-6 text-center`}>
        <Icon name="check" className="mx-auto h-10 w-10 text-emerald-600" />
        <p className="mt-2 text-lg font-semibold">Compte créé</p>
        <p className="mt-1 text-stone-600">
          {lead.name} se connecte avec le numéro {lead.phone} et son code PIN.
        </p>
      </div>
      <Section title="Dernière étape : le message de bienvenue">
        <p className="text-sm text-stone-600">Envoyez-le sur WhatsApp au responsable : lien de connexion, vidéo d&apos;explication et numéro officiel de Zedeka.</p>
        <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded-xl bg-stone-100 p-3 font-sans text-sm text-stone-700">{message}</pre>
      </Section>
      {lead.phone && (
        <a className={primary} href={whatsappLink(lead.phone, message)} target="_blank" rel="noreferrer" onClick={() => setSent(true)}>
          <Icon name="chat" className="h-5 w-5" /> {sent ? "Renvoyer sur WhatsApp" : "Envoyer sur WhatsApp"}
        </a>
      )}
      <button className={secondary} onClick={onBack}>
        Retour à mes fiches
      </button>
    </div>
  );
}
