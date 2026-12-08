// Prospections planifiées : l'équipe (admin, page Prospects) envoie un prospecteur, par son lien, à un lieu placé sur
// la carte (un commerce précis ou un coin à couvrir), un jour donné, avec une consigne. Sur son lien, le prospecteur
// voit ses missions du jour et à venir, ouvre l'itinéraire, rattache à la mission les fiches qu'il remplit sur place, puis
// la termine : sa position GPS et la distance au lieu prévu sont gardées, pour vérifier qu'il y est bien allé.
// Une mission prévue dont le jour est passé sans être terminée est « manquée ».

import { distanceKm } from "./delivery.js";

export const MISSION_STATUSES = ["PLANNED", "DONE", "CANCELLED"] as const;
// Au-delà de cette distance au lieu prévu, la mission terminée est signalée « loin du lieu » dans l'admin.
export const MISSION_NEAR_M = 300;
// Missions montrées au prospecteur : celles d'aujourd'hui, les manquées des 7 derniers jours et celles des 14 prochains.
export const MISSION_PAST_DAYS = 7;
export const MISSION_AHEAD_DAYS = 14;
const DAY = 86_400_000;

// Jour (minuit UTC, heure de Lomé) d'une date, ou d'un texte « AAAA-MM-JJ ».
export const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export function parseDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : d;
}
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

// État affiché : prévue, faite, annulée, ou manquée (prévue pour un jour passé).
export function missionState(m: { status: string; plannedFor: Date }, now: Date): "PLANNED" | "DONE" | "CANCELLED" | "MISSED" {
  if (m.status === "PLANNED" && m.plannedFor < dayOf(now)) return "MISSED";
  return m.status as "PLANNED" | "DONE" | "CANCELLED";
}

// Distance en mètres entre le prospecteur et le lieu prévu.
export const distanceMeters = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => Math.round(distanceKm(a, b) * 1000);
