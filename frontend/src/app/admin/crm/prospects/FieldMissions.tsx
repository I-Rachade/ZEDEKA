"use client";

import { useState } from "react";
import MapPicker, { type Point } from "@/components/MapPicker";
import { adminFetch } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, Card, ErrorNote, input } from "../../ui";
import { useAction, useAdmin } from "../../useAdmin";

type Link = { id: string; name: string; endedAt: string | null };
export type Mission = {
  id: string;
  fieldLinkId: string;
  link: string;
  title: string;
  area: string | null;
  latitude: number;
  longitude: number;
  plannedFor: string;
  note: string | null;
  state: "PLANNED" | "DONE" | "CANCELLED" | "MISSED";
  doneAt: string | null;
  doneBy: string | null;
  doneDistance: number | null;
  doneNote: string | null;
  far: boolean;
  leads: number;
};

const STATE = { PLANNED: "Prévue", DONE: "Faite", CANCELLED: "Annulée", MISSED: "Manquée" } as const;
const TONE = { PLANNED: "bg-sky-50 text-sky-800", DONE: "bg-emerald-50 text-emerald-800", CANCELLED: "bg-stone-100 text-stone-600", MISSED: "bg-amber-50 text-amber-800" } as const;
const day = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const todayIso = () => new Date().toISOString().slice(0, 10);

// Prospections planifiées : l'équipe envoie un prospecteur (son lien) à un lieu placé sur la carte, un jour donné, avec
// une consigne. Il voit la mission sur son lien, y rattache ses fiches et la termine sur place (distance gardée).
export default function FieldMissions() {
  const t = useT();
  const links = useAdmin<Link[]>("/crm/field-links");
  const { data, error: loadError, reload } = useAdmin<Mission[]>("/crm/field-missions?days=30");
  const { error, run } = useAction();
  const [point, setPoint] = useState<Point | null>(null);
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState<"OPEN" | "DONE" | "ALL">("OPEN");
  const open = (links.data ?? []).filter((l) => !l.endedAt);

  const cancel = (m: Mission) => {
    if (!window.confirm(t("Annuler la prospection « {title} » ?", { title: m.title }))) return;
    void run(async () => {
      await adminFetch(`/crm/field-missions/${m.id}`, { method: "PATCH", body: { status: "CANCELLED" } });
      await reload();
    });
  };
  const missions = (data ?? []).filter((m) => (filter === "ALL" ? true : filter === "DONE" ? m.state === "DONE" : m.state === "PLANNED" || m.state === "MISSED"));

  return (
    <Card title="Prospections planifiées">
      <p className="mb-2 text-sm text-stone-600">
        {t("Envoyez un prospecteur à un lieu précis, un jour donné. Il voit la mission sur son lien avec l'itinéraire, y rattache ses fiches et la termine sur place : sa position et la distance au lieu prévu sont gardées.")}
      </p>
      {(loadError || error) && <ErrorNote message={loadError ?? error} />}
      {open.length === 0 ? (
        <p className="text-sm text-stone-500">{t("Créez d'abord un lien de prospecteur.")}</p>
      ) : (
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            const v = (k: string) => String(f.get(k) ?? "").trim();
            const ok = await run(async () => {
              if (!point) throw new Error(t("Placez le lieu sur la carte"));
              await adminFetch("/crm/field-missions", {
                method: "POST",
                body: { fieldLinkId: v("fieldLinkId"), plannedFor: v("plannedFor"), title: v("title"), area: v("area") || null, note: v("note") || null, ...point },
              });
              await reload();
            });
            if (ok) {
              form.reset();
              setPoint(null);
            }
          }}
        >
          <select name="fieldLinkId" required className={input} aria-label={t("Prospecteur")}>
            {open.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <input name="plannedFor" type="date" required min={todayIso()} defaultValue={todayIso()} className={input} aria-label={t("Jour prévu")} />
          <input name="title" required minLength={2} maxLength={120} placeholder={t("Lieu ou commerce (ex. Marché de Bè, Maquis Chez Ama)")} className={input} />
          <input name="area" maxLength={80} placeholder={t("Quartier")} className={input} />
          <textarea name="note" maxLength={500} placeholder={t("Consigne (ex. faire toutes les boutiques de la rue, proposer l'offre Free)")} className={`${input} sm:col-span-2`} />
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <button type="button" onClick={() => setPicking(true)} className={buttonGhost}>
              {point ? t("Déplacer le lieu sur la carte") : t("Placer le lieu sur la carte")}
            </button>
            {point && <span className="text-sm text-emerald-700">{t("Lieu placé")}</span>}
            <button className={button}>{t("Planifier")}</button>
          </div>
        </form>
      )}
      {picking && (
        <MapPicker
          title={t("Lieu de la prospection")}
          initial={point}
          onPick={(p) => {
            setPoint(p);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {(
          [
            ["OPEN", "À faire"],
            ["DONE", "Faites"],
            ["ALL", "Toutes"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} onClick={() => setFilter(k)} className={filter === k ? button : buttonGhost}>
            {t(l)}
          </button>
        ))}
      </div>
      {missions.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">{t("Aucune prospection ici.")}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {missions.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-stone-200 p-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium">
                  {m.title} <span className="font-normal text-stone-500">· {[day(m.plannedFor), m.link, m.area].filter(Boolean).join(" · ")}</span>
                </p>
                {m.note && <p className="text-stone-600">{m.note}</p>}
                <p className="text-stone-500">
                  {t("{n} fiches", { n: m.leads })}
                  {m.state === "DONE" && m.doneAt ? ` · ${t("terminée par {who} à {m} m du lieu", { who: m.doneBy ?? "?", m: m.doneDistance ?? "?" })}` : ""}
                </p>
                {m.far && <p className="font-medium text-amber-800">{t("Terminée loin du lieu prévu")}</p>}
                {m.doneNote && <p className="text-stone-600">{m.doneNote}</p>}
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE[m.state]}`}>{t(STATE[m.state])}</span>
                <a href={`https://www.google.com/maps?q=${m.latitude},${m.longitude}`} target="_blank" rel="noreferrer" className={buttonGhost}>
                  {t("Carte")}
                </a>
                {(m.state === "PLANNED" || m.state === "MISSED") && (
                  <button onClick={() => cancel(m)} className={buttonGhost}>
                    {t("Annuler")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
