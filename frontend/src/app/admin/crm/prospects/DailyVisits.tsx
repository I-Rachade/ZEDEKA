"use client";

import { useEffect, useState } from "react";
import { adminFetch } from "@/lib/admin";
import { distanceKm, km, type Position } from "@/lib/customer";
import { useT } from "@/lib/i18n/client";
import {
  button,
  buttonGhost,
  Card,
  ErrorNote,
  input,
  StatTile,
} from "../../ui";
import { useAction, useAdmin } from "../../useAdmin";

type Result = "INTERESTED" | "MEETING" | "NO" | "ABSENT" | "NOT_DONE" | "SENT";
type Visit = {
  id: string;
  day: string;
  kind: "VISIT" | "FOLLOWUP";
  agent: string | null;
  name: string;
  category: string | null;
  area: string | null;
  address: string | null;
  phone: string | null;
  landline: boolean;
  reason: string | null;
  hook: string | null;
  whatsappUrl: string | null;
  note: string | null;
  result: Result | null;
  resultNote: string | null;
  resultAt: string | null;
  resultBy: string | null;
  salesLeadId: string | null;
  state: "TODO" | "LATE" | "DONE";
  // Position approchée : centre de la zone du quartier reconnu dans l'adresse.
  place: { zone: string; latitude: number; longitude: number } | null;
};
type Data = {
  day: string;
  today: string;
  visits: Visit[];
  late: Visit[];
  summary: Record<string, number>;
  days: string[];
};

const RESULT: Record<Result, string> = {
  INTERESTED: "Intéressé",
  MEETING: "RDV pris",
  NO: "Pas intéressé",
  ABSENT: "Fermé ou absent",
  NOT_DONE: "Pas faite",
  SENT: "Envoyée, pas de réponse",
};
const TONE: Record<Result, string> = {
  INTERESTED: "bg-emerald-50 text-emerald-800",
  MEETING: "bg-emerald-100 text-emerald-900",
  NO: "bg-stone-100 text-stone-700",
  ABSENT: "bg-amber-50 text-amber-800",
  NOT_DONE: "bg-rose-50 text-rose-800",
  SENT: "bg-sky-50 text-sky-800",
};
// Choix proposés : une visite (Romeo) ou une relance (Emefa).
const CHOICES: Record<Visit["kind"], Result[]> = {
  VISIT: ["INTERESTED", "MEETING", "NO", "ABSENT", "NOT_DONE"],
  FOLLOWUP: ["SENT", "INTERESTED", "MEETING", "NO", "NOT_DONE"],
};
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
const shortDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const shift = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const telOf = (phone: string) => `tel:${phone.replace(/\s+/g, "")}`;
const NEAR_KEY = "zedeka.admin.visits.near";
// Position du téléphone (GPS), pour « Près de moi ».
const locate = () =>
  new Promise<Position | null>((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 2 * 60_000 },
    );
  });

// Prospection du jour : les premières visites de Romeo et les relances d'Emefa de la liste préparée chaque matin, avec
// le message WhatsApp prêt. L'équipe note ici le résultat de chaque visite ; un intérêt ou un rendez-vous ouvre la
// fiche du prospect (suivi en 7 étapes).
export default function DailyVisits({
  onLeadChange,
}: {
  onLeadChange?: () => void;
}) {
  const t = useT();
  const [day, setDay] = useState<string | null>(null);
  const {
    data,
    error: loadError,
    reload,
  } = useAdmin<Data>(`/crm/visits${day ? `?day=${day}` : ""}`);
  const { error, run } = useAction();
  const [importing, setImporting] = useState(false);
  const [showLate, setShowLate] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // « Près de moi » : les commerces les plus proches du téléphone d'abord (choix gardé sur l'appareil).
  const [me, setMe] = useState<Position | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const near = async (on: boolean) => {
    setLocateError(null);
    if (!on) {
      setMe(null);
      localStorage.removeItem(NEAR_KEY);
      return;
    }
    setLocating(true);
    const pos = await locate();
    setLocating(false);
    if (!pos) {
      setLocateError(
        t(
          "Position introuvable : autorisez la localisation du téléphone, puis réessayez.",
        ),
      );
      return;
    }
    setMe(pos);
    localStorage.setItem(NEAR_KEY, "1");
  };
  useEffect(() => {
    if (localStorage.getItem(NEAR_KEY)) void near(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const distOf = (v: Visit) => (me && v.place ? distanceKm(me, v.place) : null);
  // Du plus proche au plus loin ; les commerces sans quartier reconnu restent à la fin, dans l'ordre de la liste.
  const byDistance = (list: Visit[]) =>
    me
      ? [...list].sort(
          (a, b) =>
            (distOf(a) ?? Number.POSITIVE_INFINITY) -
            (distOf(b) ?? Number.POSITIVE_INFINITY),
        )
      : list;

  const setResult = (v: Visit, result: Result | null) =>
    run(async () => {
      let resultNote: string | null = v.resultNote;
      if (result && result !== v.result) {
        const note = window.prompt(
          t(
            "Un mot sur « {name} » (facultatif) : date d'installation, formule, objection...",
            { name: v.name },
          ),
          v.resultNote ?? "",
        );
        if (note === null) return;
        resultNote = note.trim() || null;
      }
      await adminFetch(`/crm/visits/${v.id}`, {
        method: "PATCH",
        body: { result, resultNote: result ? resultNote : null },
      });
      await reload();
      if (result === "INTERESTED" || result === "MEETING") onLeadChange?.();
    });

  const current = data?.day ?? day ?? "";
  const visits = byDistance(
    (data?.visits ?? []).filter((v) => v.kind === "VISIT"),
  );
  const followUps = byDistance(
    (data?.visits ?? []).filter((v) => v.kind === "FOLLOWUP"),
  );
  const late = byDistance(data?.late ?? []);
  const s = data?.summary ?? {};

  const row = (v: Visit, withDay = false) => (
    <li
      key={v.id}
      className={`rounded-xl border p-2 text-sm ${v.state === "LATE" ? "border-amber-300 bg-amber-50/40" : "border-stone-200"}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            {v.name}{" "}
            <span className="font-normal text-stone-500">
              ·{" "}
              {[withDay ? shortDay(v.day) : null, v.category, v.area, v.agent]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </p>
          {me && (
            <p className="text-xs font-medium text-sky-800">
              {distOf(v) === null
                ? t("Distance inconnue : quartier pas reconnu")
                : distOf(v)! < 0.5
                  ? t("Dans votre quartier ({zone})", { zone: v.place!.zone })
                  : t("environ {d} de vous (quartier {zone})", {
                      d: km(distOf(v)!),
                      zone: v.place!.zone,
                    })}
            </p>
          )}
          {v.phone && (
            <p>
              <a
                href={telOf(v.phone)}
                className="font-medium text-emerald-800 tabular-nums hover:underline"
              >
                {v.phone}
              </a>
              {v.landline && (
                <span className="text-stone-500">
                  {" "}
                  · {t("fixe, pas de WhatsApp")}
                </span>
              )}
            </p>
          )}
          {v.address && <p className="text-stone-600">{v.address}</p>}
          {v.note && <p className="text-stone-600">{v.note}</p>}
          {v.hook && <p className="text-stone-500 italic">{v.hook}</p>}
          {v.result && (
            <p className="mt-1">
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE[v.result]}`}
              >
                {t(RESULT[v.result])}
              </span>
              {v.resultNote && (
                <span className="text-stone-700"> {v.resultNote}</span>
              )}
              {v.resultBy && (
                <span className="text-stone-500">
                  {" "}
                  · {t("noté par {who}", { who: v.resultBy })}
                </span>
              )}
              {v.salesLeadId && (
                <span className="text-emerald-700">
                  {" "}
                  · {t("fiche prospect ouverte")}
                </span>
              )}
            </p>
          )}
          {v.state === "LATE" && (
            <p className="font-medium text-amber-800">
              {t("Résultat pas encore noté")}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {v.phone && (
            <a href={telOf(v.phone)} className={buttonGhost}>
              {v.landline ? t("Appeler (fixe)") : t("Appeler")}
            </a>
          )}
          {v.whatsappUrl && (
            <a
              href={v.whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonGhost}
            >
              {t("WhatsApp, message prêt")}
            </a>
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {CHOICES[v.kind].map((r) => (
          <button
            key={r}
            onClick={() => void setResult(v, v.result === r ? null : r)}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium ${v.result === r ? `${TONE[r]} border-transparent ring-1 ring-current` : "border-stone-200 text-stone-700 hover:bg-stone-50"}`}
            aria-pressed={v.result === r}
          >
            {t(RESULT[r])}
          </button>
        ))}
      </div>
    </li>
  );

  return (
    <Card title="Prospection du jour">
      <p className="mb-2 text-sm text-stone-600">
        {t(
          "Les premières visites de Romeo et les relances d'Emefa, tirées de la liste préparée chaque matin à 7 h 22. Notez le résultat de chaque visite : un intérêt ou un rendez-vous ouvre la fiche du prospect.",
        )}
      </p>
      {(loadError || error) && <ErrorNote message={loadError ?? error} />}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          onClick={() => setDay(shift(current, -1))}
          className={buttonGhost}
          disabled={!current}
          aria-label={t("Jour précédent")}
        >
          ‹
        </button>
        <input
          type="date"
          value={current}
          onChange={(e) => e.target.value && setDay(e.target.value)}
          className={`${input} max-w-[11rem]`}
          aria-label={t("Jour")}
        />
        <button
          onClick={() => setDay(shift(current, 1))}
          className={buttonGhost}
          disabled={!current}
          aria-label={t("Jour suivant")}
        >
          ›
        </button>
        {data && current !== data.today && (
          <button onClick={() => setDay(data.today)} className={buttonGhost}>
            {t("Aujourd'hui")}
          </button>
        )}
        <span className="text-sm font-medium capitalize text-stone-700">
          {current && dayLabel(current)}
        </span>
        <button
          onClick={() => void near(!me)}
          className={me ? button : buttonGhost}
          aria-pressed={!!me}
          disabled={locating}
        >
          {locating ? t("Localisation...") : t("Près de moi")}
        </button>
        <button
          onClick={() => setImporting((v) => !v)}
          className={`${buttonGhost} ml-auto`}
        >
          {t("Importer une liste")}
        </button>
      </div>
      {importing && (
        <form
          className="mb-3 grid gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            const file = f.get("file");
            const text =
              file instanceof File && file.size > 0
                ? await file.text()
                : String(f.get("markdown") ?? "");
            await run(async () => {
              const r = await adminFetch<{
                day: string;
                added: number;
                skipped: number;
              }>("/crm/visits/import", {
                method: "POST",
                body: { markdown: text },
              });
              setMessage(
                t("Liste du {day} : {added} ajoutées, {skipped} déjà là.", {
                  day: shortDay(r.day),
                  added: r.added,
                  skipped: r.skipped,
                }),
              );
              setImporting(false);
              setDay(r.day);
              await reload();
            });
          }}
        >
          <p className="text-sm text-stone-600">
            {t(
              "Fichier liste-du-jour (AAAA-MM-JJ.md) ou texte collé. Les visites déjà importées et leurs résultats ne changent pas.",
            )}
          </p>
          <input
            type="file"
            name="file"
            accept=".md,.txt,text/markdown,text/plain"
            className="text-sm"
          />
          <textarea
            name="markdown"
            rows={5}
            placeholder={t("Ou collez ici le texte de la liste du jour")}
            className={input}
          />
          <div>
            <button className={button}>{t("Importer")}</button>
          </div>
        </form>
      )}
      {message && <p className="mb-2 text-sm text-emerald-700">{message}</p>}
      {locateError && (
        <p className="mb-2 text-sm text-rose-700">{locateError}</p>
      )}
      {me && (
        <p className="mb-2 text-xs text-stone-500">
          {t(
            "Triées du plus proche au plus loin. Distance à vol d'oiseau, au quartier près : l'adresse exacte n'est pas encore placée sur la carte.",
          )}
        </p>
      )}

      {data && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile
            label="Visites (30 jours)"
            value={s.visits ?? 0}
            hint="relances en plus"
          />
          <StatTile
            label="Résultats notés"
            value={`${s.noted ?? 0} / ${(s.visits ?? 0) + (s.followUps ?? 0)}`}
          />
          <StatTile
            label="Intéressés ou RDV"
            value={(s.INTERESTED ?? 0) + (s.MEETING ?? 0)}
          />
          <StatTile
            label="Sans résultat"
            value={late.length}
            hint="jours passés"
          />
        </div>
      )}

      {late.length > 0 && (
        <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-amber-900">
              {t(
                "{n} visites ou relances des jours passés sans résultat noté.",
                { n: late.length },
              )}
            </p>
            <button
              onClick={() => setShowLate((v) => !v)}
              className={buttonGhost}
            >
              {showLate ? t("Masquer") : t("Noter les résultats")}
            </button>
          </div>
          {showLate && (
            <ul className="mt-2 space-y-2">{late.map((v) => row(v, true))}</ul>
          )}
        </div>
      )}

      {data && data.visits.length === 0 ? (
        <p className="text-sm text-stone-500">
          {t("Aucune visite ni relance importée pour ce jour.")}
        </p>
      ) : (
        <>
          {visits.length > 0 && (
            <>
              <h3 className="mt-1 mb-2 text-sm font-semibold text-stone-800">
                {t("Visites ({n})", { n: visits.length })}
              </h3>
              <ul className="space-y-2">{visits.map((v) => row(v))}</ul>
            </>
          )}
          {followUps.length > 0 && (
            <>
              <h3 className="mt-4 mb-1 text-sm font-semibold text-stone-800">
                {t("Relances ({n})", { n: followUps.length })}
              </h3>
              <p className="mb-2 text-xs text-stone-500">
                {t(
                  "À envoyer après le OK écrit de Rachade, et seulement si la visite a bien eu lieu.",
                )}
              </p>
              <ul className="space-y-2">{followUps.map((v) => row(v))}</ul>
            </>
          )}
        </>
      )}
    </Card>
  );
}
