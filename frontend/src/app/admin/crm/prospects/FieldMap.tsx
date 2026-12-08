"use client";

import "leaflet/dist/leaflet.css";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { addBaseLayer } from "@/lib/mapTiles";
import { button, buttonGhost, Card, ErrorNote } from "../../ui";
import { useAdmin } from "../../useAdmin";
import type { Mission } from "./FieldMissions";

type Agent = { name: string; leads: number; accounts: number; checkins: number; areas: string[]; lastAt: string | null };
type Point = { id: string; name: string; area: string | null; agent: string; status: string; interest: string | null; accountCreatedAt: string | null; latitude: number; longitude: number; createdAt: string };
type Checkin = { id: string; agent: string; link: string; latitude: number | null; longitude: number | null; createdAt: string };
type Activity = { days: number; agents: Agent[]; leads: Point[]; checkins: Checkin[] };

// Une couleur par prospecteur, dans l'ordre de la liste.
const COLORS = ["#047857", "#2563eb", "#d97706", "#dc2626", "#7c3aed", "#0891b2", "#db2777", "#65a30d", "#57534e", "#ea580c"];
const LOME: [number, number] = [6.1375, 1.2123];
const when = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// Carte de la prospection : chaque point est la position du prospecteur quand il a envoyé une fiche (plein) ou fait
// son check-in (cercle vide), une couleur par prospecteur. Montre quels quartiers ont été prospectés, et par qui.
export default function FieldMap() {
  const t = useT();
  const [days, setDays] = useState(30);
  const [only, setOnly] = useState<string | null>(null);
  const { data, error } = useAdmin<Activity>(`/crm/field-activity?days=${days}`);
  const missions = useAdmin<Mission[]>(`/crm/field-missions?days=${days}`).data;
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import("leaflet").then((L) => {
      if (cancelled || !box.current) return;
      const m = L.map(box.current, { scrollWheelZoom: false }).setView(LOME, 12);
      addBaseLayer(L, m);
      map.current = m;
      layer.current = L.layerGroup().addTo(m);
      setReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  const color = (agent: string) => COLORS[Math.max(0, data?.agents.findIndex((a) => a.name === agent) ?? 0) % COLORS.length];

  useEffect(() => {
    if (!ready || !data || !map.current || !layer.current) return;
    let cancelled = false;
    import("leaflet").then((L) => {
      if (cancelled || !layer.current || !map.current) return;
      layer.current.clearLayers();
      const shown: [number, number][] = [];
      // Prospections planifiées : carré pointillé, bleu (prévue), orange (manquée) ou vert (faite).
      for (const m of missions ?? []) {
        if (m.state === "CANCELLED" || (only && m.link !== only && m.doneBy !== only)) continue;
        shown.push([m.latitude, m.longitude]);
        const tone = m.state === "DONE" ? "#047857" : m.state === "MISSED" ? "#d97706" : "#2563eb";
        L.circleMarker([m.latitude, m.longitude], { radius: 13, color: tone, weight: 2, dashArray: "4 4", fillColor: tone, fillOpacity: 0.08 })
          .bindPopup(`<b>${esc(m.title)}</b><br>${esc(t("Prospection planifiée"))} · ${esc(m.link)}<br>${esc(new Date(m.plannedFor).toLocaleDateString("fr-FR", { timeZone: "UTC" }))}`)
          .addTo(layer.current);
      }
      for (const c of data.checkins) {
        if (c.latitude == null || c.longitude == null || (only && c.agent !== only)) continue;
        shown.push([c.latitude, c.longitude]);
        L.circleMarker([c.latitude, c.longitude], { radius: 7, color: color(c.agent), weight: 3, fillOpacity: 0 })
          .bindPopup(`<b>${esc(t("Check-in"))}</b><br>${esc(c.agent)} · ${esc(when(c.createdAt))}`)
          .addTo(layer.current);
      }
      for (const l of data.leads) {
        if (only && l.agent !== only) continue;
        shown.push([l.latitude, l.longitude]);
        L.circleMarker([l.latitude, l.longitude], { radius: 7, color: "#fff", weight: 2, fillColor: color(l.agent), fillOpacity: 1 })
          .bindPopup(
            `<b>${esc(l.name)}</b>${l.area ? ` · ${esc(l.area)}` : ""}<br>${esc(l.agent)} · ${esc(when(l.createdAt))}${l.accountCreatedAt ? `<br>${esc(t("Compte créé"))}` : ""}`,
          )
          .addTo(layer.current);
      }
      if (shown.length) map.current.fitBounds(L.latLngBounds(shown), { padding: [24, 24], maxZoom: 16 });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- couleur dérivée de data
  }, [ready, data, missions, only]);

  return (
    <Card title="Carte de la prospection">
      <p className="mb-2 text-sm text-stone-600">
        {t("Position du prospecteur à chaque fiche envoyée (point plein) et à chaque check-in (cercle). Une couleur par prospecteur.")}{" "}
        {t("Grands cercles pointillés : prospections planifiées (bleu prévue, orange manquée, vert faite).")}
      </p>
      <div className="mb-2 flex flex-wrap gap-2">
        {[7, 30, 90].map((d) => (
          <button key={d} onClick={() => setDays(d)} className={days === d ? button : buttonGhost}>
            {t("{n} jours", { n: d })}
          </button>
        ))}
      </div>
      {error && <ErrorNote message={error} />}
      <div ref={box} className="h-80 w-full overflow-hidden rounded-xl bg-stone-100" role="img" aria-label={t("Carte de la prospection")} />
      {data && data.agents.length > 0 && (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-stone-500">
              <th className="py-1">{t("Prospecteur")}</th>
              <th>{t("Fiches")}</th>
              <th>{t("Comptes")}</th>
              <th>{t("Check-ins")}</th>
              <th>{t("Quartiers")}</th>
            </tr>
          </thead>
          <tbody>
            {data.agents.map((a) => (
              <tr key={a.name} className={`cursor-pointer border-t border-stone-100 ${only === a.name ? "bg-emerald-50" : ""}`} onClick={() => setOnly(only === a.name ? null : a.name)}>
                <td className="py-1 font-medium">
                  <span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: color(a.name) }} />
                  {a.name}
                </td>
                <td>{a.leads}</td>
                <td>{a.accounts}</td>
                <td>{a.checkins}</td>
                <td className="text-stone-600">{a.areas.join(", ") || "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && data.agents.length === 0 && <p className="mt-2 text-sm text-stone-500">{t("Aucune prospection sur cette période.")}</p>}
      {only && (
        <button onClick={() => setOnly(null)} className={`${buttonGhost} mt-2`}>
          {t("Voir tous les prospecteurs")}
        </button>
      )}
    </Card>
  );
}
