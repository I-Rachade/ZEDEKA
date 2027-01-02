import { type Request, type Response, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { distanceKm, type Point } from "./delivery.js";
import { releaseAtEndOfShift } from "./fleet.js";
import { issueLiveTicket } from "./live.js";
import { busyOrderWhere } from "./scheduledPickup.js";
import { type Staff, type TeamRole } from "./team.js";
import { postBot } from "./teamChat.js";
import { firstError } from "./util.js";

// Appli d'équipe, étape 1 (31 décembre 2026, plan validé par Rachade) : statut de chaque membre de l'équipe et
// tableau « Qui fait quoi ».
// Deux couches, comme Slack :
// - le statut AUTOMATIQUE d'un livreur, calculé à la lecture depuis ses courses, sa position et ses problèmes ouverts :
//   hors ligne, disponible, vers le ramassage, au point de retrait, en livraison, problème. Rien n'est recopié en base :
//   le statut ne peut pas être faux ou en retard sur la course ;
// - le statut CHOISI À LA MAIN (pause, recharge, panne, bouchon ; au bureau : en réunion, sur le terrain…), avec une
//   heure de fin facultative, gardé dans TeamPresence. Le dispatch peut le corriger ; tout changement va dans
//   TeamPresenceEvent (qui, quoi, quand, par qui).
// Règles validées :
// 1. Un statut à la main tient jusqu'à sa fin. Un événement de course (course proposée ou attribuée après lui) le remplace.
// 2. Pause, recharge et panne : aucune course proposée par l'attribution automatique (src/autoDispatch.ts).
// 3. Une correction du dispatch garde le nom de qui l'a faite.
// Qui voit le tableau : toute l'équipe de l'admin, et les livreurs SALARIÉS (appli Équipe). Les indépendants (appli
// Livreur) peuvent choisir leur statut, mais ne voient pas l'équipe. Jamais de numéro ni d'adresse de client : la course
// d'un collègue est montrée par son code, son étape, le restaurant et la zone de livraison.

export type Tone = "green" | "blue" | "orange" | "red" | "grey" | "purple";
type StatusDef = { label: string; tone: Tone };

// Statuts automatiques d'un livreur.
export const AUTO_STATUSES = {
  OFFLINE: { label: "Hors ligne", tone: "grey" },
  AVAILABLE: { label: "Disponible", tone: "green" },
  TO_PICKUP: { label: "Vers le ramassage", tone: "blue" },
  AT_PICKUP: { label: "Au point de retrait", tone: "blue" },
  DELIVERING: { label: "En livraison", tone: "blue" },
  PROBLEM: { label: "Problème", tone: "red" },
} as const satisfies Record<string, StatusDef>;

// Statuts qu'un livreur choisit à la main. blocks : aucune course proposée automatiquement.
// TRAFFIC ne vaut que pendant une course. END_OF_SHIFT n'est pas gardé : il met le livreur hors ligne.
export const DRIVER_MANUAL = {
  PAUSE: { label: "En pause", tone: "orange", blocks: true },
  CHARGING: { label: "Recharge / batterie", tone: "orange", blocks: true },
  BREAKDOWN: { label: "Panne", tone: "red", blocks: true },
  TRAFFIC: { label: "Bouchon / retard", tone: "blue", blocks: false },
  END_OF_SHIFT: { label: "Fin de service", tone: "grey", blocks: false },
} as const satisfies Record<string, StatusDef & { blocks: boolean }>;
export type DriverManual = keyof typeof DRIVER_MANUAL;
export const BLOCKING: DriverManual[] = (Object.keys(DRIVER_MANUAL) as DriverManual[]).filter((k) => DRIVER_MANUAL[k].blocks);
// Durées proposées pour une pause (minutes) ; au-delà de PAUSE_MAX_MIN, refusé.
export const PAUSE_MINUTES = [15, 30, 60] as const;
export const PAUSE_MAX_MIN = 60;

// Statuts du bureau (choisis à la main). Le rôle propose les plus utiles (STAFF_SUGGESTED) ; tous restent permis.
export const STAFF_STATUSES = {
  AVAILABLE: { label: "Disponible", tone: "green" },
  BUSY: { label: "Occupé", tone: "blue" },
  OFFICE: { label: "Au bureau", tone: "blue" },
  ON_CALL: { label: "En appel", tone: "blue" },
  MEETING: { label: "En réunion", tone: "purple" },
  IN_FIELD: { label: "Sur le terrain", tone: "purple" },
  VISITING: { label: "En visite", tone: "purple" },
  SHOOTING: { label: "En tournage", tone: "purple" },
  EDITING: { label: "Montage", tone: "purple" },
  BREAK: { label: "En pause", tone: "orange" },
  ABSENT: { label: "Absent", tone: "grey" },
} as const satisfies Record<string, StatusDef>;
export type StaffStatus = keyof typeof STAFF_STATUSES;
const STAFF_COMMON: StaffStatus[] = ["AVAILABLE", "BUSY", "MEETING", "BREAK", "ABSENT"];
export const STAFF_SUGGESTED: Partial<Record<TeamRole, StaffStatus[]>> = {
  SECRETARY: ["OFFICE", "ON_CALL", "BREAK", "ABSENT"],
  FIELD: ["IN_FIELD", "VISITING", "OFFICE", "ABSENT"],
  VIDEO: ["SHOOTING", "EDITING", "OFFICE", "ABSENT"],
};
export const suggestedFor = (role: TeamRole): StaffStatus[] => STAFF_SUGGESTED[role] ?? STAFF_COMMON;

// Métier affiché sur le tableau.
export const JOB_LABEL: Record<string, string> = {
  DRIVER_STAFF: "Livreur salarié",
  DRIVER_FREELANCE: "Livreur indépendant",
  DIRECTOR: "Direction",
  DEPUTY: "Direction",
  MANAGER: "Dispatch",
  DISPATCHER: "Dispatch",
  SECRETARY: "Secrétariat",
  FIELD: "Terrain",
  VIDEO: "Vidéaste",
  HR: "Ressources humaines",
  ACCOUNTANT: "Comptabilité",
};

// Distance au point de retrait sous laquelle le livreur est « au point de retrait », et âge maximum de sa position.
export const AT_PICKUP_M = 100;
export const FRESH_POSITION_MS = 5 * 60_000;
// Position montrée sur la carte de l'équipe : 15 dernières minutes.
export const MAP_POSITION_MS = 15 * 60_000;

export type Manual = { status: string; note: string | null; until: Date | null; updatedAt: Date };
export type DriverFacts = {
  online: boolean;
  // Course en cours (la plus avancée) : étape, point de retrait.
  activeOrder: { status: string; pickup: Point | null } | null;
  position: { latitude: number; longitude: number; at: Date } | null;
  openIssue: { kind: string; createdAt: Date } | null;
  manual: Manual | null;
  // Dernière course proposée ou attribuée : un statut à la main plus ancien ne compte plus (règle 1).
  lastCourseEventAt: Date | null;
};
export type Computed = { status: string; label: string; tone: Tone; source: "AUTO" | "MANUAL"; note: string | null; until: Date | null; since: Date | null };

// Statut à la main encore valable : pas fini, et pas remplacé par une course plus récente.
export function manualStillValid(m: Manual | null, now: Date, lastCourseEventAt: Date | null = null): m is Manual {
  if (!m) return false;
  if (m.until && m.until.getTime() <= now.getTime()) return false;
  if (lastCourseEventAt && m.updatedAt.getTime() < lastCourseEventAt.getTime()) return false;
  return true;
}

const auto = (status: keyof typeof AUTO_STATUSES, since: Date | null = null): Computed => ({ status, ...AUTO_STATUSES[status], source: "AUTO", note: null, until: null, since });
const manualOf = (m: Manual): Computed => {
  const def = (DRIVER_MANUAL as Record<string, StatusDef>)[m.status] ?? (STAFF_STATUSES as Record<string, StatusDef>)[m.status] ?? { label: m.status, tone: "grey" as Tone };
  return { status: m.status, label: def.label, tone: def.tone, source: "MANUAL", note: m.note, until: m.until, since: m.updatedAt };
};

// Statut d'un livreur (voir les règles en tête du fichier).
export function driverStatus(f: DriverFacts, now = new Date()): Computed {
  if (!f.online) return auto("OFFLINE");
  if (f.openIssue) return { ...auto("PROBLEM", f.openIssue.createdAt), note: f.openIssue.kind };
  const manual = manualStillValid(f.manual, now, f.lastCourseEventAt) ? f.manual : null;
  if (f.activeOrder) {
    if (manual?.status === "TRAFFIC") return manualOf(manual);
    if (f.activeOrder.status === "PICKED_UP") return auto("DELIVERING");
    const fresh = f.position && now.getTime() - f.position.at.getTime() < FRESH_POSITION_MS;
    if (fresh && f.activeOrder.pickup && distanceKm(f.activeOrder.pickup, f.position!) * 1000 <= AT_PICKUP_M) return auto("AT_PICKUP");
    return auto("TO_PICKUP");
  }
  if (manual && manual.status !== "TRAFFIC") return manualOf(manual);
  return auto("AVAILABLE");
}

// Statut d'un membre du bureau : celui qu'il a choisi, sinon « pas de statut ».
export function staffStatus(m: Manual | null, now = new Date()): Computed | null {
  return manualStillValid(m, now) ? manualOf(m) : null;
}

// Le livreur refuse-t-il les offres automatiques (pause, recharge, panne encore valables) ?
export function blocksOffers(m: Manual | null, now = new Date(), lastCourseEventAt: Date | null = null): boolean {
  return manualStillValid(m, now, lastCourseEventAt) && (BLOCKING as string[]).includes(m.status);
}

// Ids des livreurs en pause, recharge ou panne (pour l'attribution automatique). Fausse base sans la table : aucun.
export async function blockedDriverIds(prisma: PrismaClient, now = new Date()): Promise<Set<string>> {
  const table = (prisma as Partial<PrismaClient>).teamPresence;
  if (!table) return new Set();
  const rows = await table.findMany({ where: { subject: { startsWith: "driver:" }, status: { in: BLOCKING } }, select: { subject: true, status: true, note: true, until: true, updatedAt: true } });
  const ids = rows.filter((r) => blocksOffers(r, now)).map((r) => r.subject.slice("driver:".length));
  if (!ids.length) return new Set();
  // Règle 1 : une course proposée ou attribuée après la pause l'a remplacée.
  const blocked = new Set<string>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const last = await prisma.driverAssignment.groupBy({ by: ["driverId"], where: { driverId: { in: chunk } }, _max: { createdAt: true } });
    const lastBy = new Map(last.map((l) => [l.driverId, l._max.createdAt]));
    for (const r of rows) {
      const id = r.subject.slice("driver:".length);
      if (chunk.includes(id) && blocksOffers(r, now, lastBy.get(id) ?? null)) blocked.add(id);
    }
  }
  return blocked;
}

// Début du jour à Lomé (UTC+0).
const startOfDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

export type BoardViewer = { kind: "STAFF"; role: TeamRole } | { kind: "DRIVER"; id: string };
export type BoardMember = {
  subject: string;
  name: string;
  job: string;
  kind: "DRIVER" | "STAFF";
  status: Computed | null;
  order: { code: string; type: string; step: string; from: string | null; to: string | null; since: Date | null } | null;
  today: { delivered: number } | null;
  position: { latitude: number; longitude: number; at: Date } | null;
  lastSeenAt: Date | null;
};

// Ordre du tableau : problèmes, en course, libres, pause et recharge, statut du bureau, hors ligne.
const RANK: Record<string, number> = { PROBLEM: 0, BREAKDOWN: 0, TO_PICKUP: 1, AT_PICKUP: 1, DELIVERING: 1, TRAFFIC: 1, AVAILABLE: 2, PAUSE: 3, CHARGING: 3 };
const rankOf = (m: BoardMember) => (m.status ? (RANK[m.status.status] ?? (m.kind === "STAFF" ? 4 : 5)) : 6) + (m.status?.status === "OFFLINE" ? 10 : 0);

// Tableau « Qui fait quoi ». Lectures sans liste d'ids longue (D1 : 100 valeurs au plus par requête).
export async function buildBoard(prisma: PrismaClient, _viewer: BoardViewer, now = new Date()): Promise<BoardMember[]> {
  const [drivers, staff, presences, active, issues, assignments, delivered] = await Promise.all([
    prisma.driver.findMany({
      where: { active: true, status: "APPROVED", deletedAt: null, deliveries: true },
      select: { id: true, name: true, employment: true, online: true, lastSeenAt: true, lastLatitude: true, lastLongitude: true, lastLocationAt: true },
      orderBy: { name: "asc" },
    }),
    prisma.teamMember.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
    prisma.teamPresence.findMany(),
    prisma.order.findMany({
      where: { driverId: { not: null }, ...busyOrderWhere(now) },
      select: {
        driverId: true,
        code: true,
        type: true,
        status: true,
        pickupLatitude: true,
        pickupLongitude: true,
        pickedUpAt: true,
        createdAt: true,
        restaurant: { select: { name: true, latitude: true, longitude: true } },
        zone: { select: { name: true } },
        assignments: { where: { status: "ACCEPTED" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true, respondedAt: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.driverIssue.findMany({ where: { resolvedAt: null, createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) } }, select: { driverId: true, kind: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
    prisma.driverAssignment.groupBy({ by: ["driverId"], where: { createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) } }, _max: { createdAt: true } }),
    prisma.order.groupBy({ by: ["driverId"], where: { status: "DELIVERED", deliveredAt: { gte: startOfDay(now) }, driverId: { not: null } }, _count: { _all: true } }),
  ]);
  const presenceBy = new Map(presences.map((p) => [p.subject, p]));
  const lastCourseBy = new Map(assignments.map((a) => [a.driverId, a._max.createdAt]));
  const deliveredBy = new Map(delivered.map((d) => [d.driverId, d._count._all]));
  const issueBy = new Map<string, { kind: string; createdAt: Date }>();
  for (const i of issues) if (!issueBy.has(i.driverId)) issueBy.set(i.driverId, i);
  // Course montrée : celle déjà récupérée d'abord, sinon la plus ancienne.
  const orderBy = new Map<string, (typeof active)[number]>();
  for (const o of active) {
    const cur = orderBy.get(o.driverId!);
    if (!cur || (o.status === "PICKED_UP" && cur.status !== "PICKED_UP")) orderBy.set(o.driverId!, o);
  }

  const out: BoardMember[] = drivers.map((d) => {
    const o = orderBy.get(d.id) ?? null;
    const pickup: Point | null =
      o?.pickupLatitude != null && o.pickupLongitude != null
        ? { latitude: o.pickupLatitude, longitude: o.pickupLongitude }
        : o?.restaurant?.latitude != null && o.restaurant.longitude != null
          ? { latitude: o.restaurant.latitude, longitude: o.restaurant.longitude }
          : null;
    const position = d.lastLatitude != null && d.lastLongitude != null && d.lastLocationAt ? { latitude: d.lastLatitude, longitude: d.lastLongitude, at: d.lastLocationAt } : null;
    const status = driverStatus(
      { online: d.online, activeOrder: o ? { status: o.status, pickup } : null, position, openIssue: issueBy.get(d.id) ?? null, manual: presenceBy.get(`driver:${d.id}`) ?? null, lastCourseEventAt: lastCourseBy.get(d.id) ?? null },
      now,
    );
    const accepted = o?.assignments[0];
    return {
      subject: `driver:${d.id}`,
      name: d.name,
      job: JOB_LABEL[d.employment === "STAFF" ? "DRIVER_STAFF" : "DRIVER_FREELANCE"],
      kind: "DRIVER",
      status,
      order: o
        ? {
            code: o.code,
            type: o.type,
            step: status.status === "TRAFFIC" ? (o.status === "PICKED_UP" ? "DELIVERING" : "TO_PICKUP") : status.status,
            from: o.restaurant?.name ?? null,
            to: o.zone?.name ?? null,
            since: o.status === "PICKED_UP" ? o.pickedUpAt : (accepted?.respondedAt ?? accepted?.createdAt ?? o.createdAt),
          }
        : null,
      today: { delivered: deliveredBy.get(d.id) ?? 0 },
      position: position && now.getTime() - position.at.getTime() < MAP_POSITION_MS && d.online ? position : null,
      lastSeenAt: d.lastSeenAt,
    };
  });
  for (const m of staff) {
    out.push({
      subject: `staff:${m.id}`,
      name: m.name,
      job: JOB_LABEL[m.role] ?? m.role,
      kind: "STAFF",
      status: staffStatus(presenceBy.get(`staff:${m.id}`) ?? null, now),
      order: null,
      today: null,
      position: null,
      lastSeenAt: null,
    });
  }
  return out.sort((a, b) => rankOf(a) - rankOf(b) || a.name.localeCompare(b.name, "fr"));
}

// Compteurs du haut du tableau.
export function boardCounts(members: BoardMember[]) {
  const drivers = members.filter((m) => m.kind === "DRIVER");
  const s = (m: BoardMember) => m.status?.status ?? "";
  return {
    onDuty: drivers.filter((m) => s(m) !== "OFFLINE").length,
    onCourse: drivers.filter((m) => ["TO_PICKUP", "AT_PICKUP", "DELIVERING", "TRAFFIC"].includes(s(m))).length,
    available: drivers.filter((m) => s(m) === "AVAILABLE").length,
    paused: drivers.filter((m) => ["PAUSE", "CHARGING"].includes(s(m))).length,
    problems: drivers.filter((m) => ["PROBLEM", "BREAKDOWN"].includes(s(m))).length,
  };
}

// --- Écriture d'un statut ---

const driverInput = z.object({
  status: z.enum(Object.keys(DRIVER_MANUAL) as [DriverManual, ...DriverManual[]]).nullable(),
  minutes: z.number().int().min(1).max(12 * 60).optional(),
  note: z.string().trim().max(120).optional(),
});
const staffInput = z.object({
  status: z.enum(Object.keys(STAFF_STATUSES) as [StaffStatus, ...StaffStatus[]]).nullable(),
  minutes: z.number().int().min(1).max(12 * 60).optional(),
  note: z.string().trim().max(120).optional(),
});

class PresenceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Garde (ou efface, status null) le statut à la main d'un sujet, et l'écrit dans l'historique.
async function savePresence(prisma: PrismaClient, subject: string, status: string | null, opts: { minutes?: number; note?: string; source: "MANUAL" | "DISPATCH"; byName: string | null }, now: Date) {
  const until = status && opts.minutes ? new Date(now.getTime() + opts.minutes * 60_000) : null;
  const note = opts.note || null;
  if (status) {
    await prisma.teamPresence.upsert({
      where: { subject },
      update: { status, note, until, setBy: opts.byName, updatedAt: now },
      create: { subject, status, note, until, setBy: opts.byName, updatedAt: now },
    });
  } else {
    await prisma.teamPresence.deleteMany({ where: { subject } });
  }
  await prisma.teamPresenceEvent.create({ data: { subject, status: status ?? "CLEAR", source: status ? opts.source : "CLEAR", note, until, byName: opts.byName, createdAt: now } });
}

// Statut d'un livreur, choisi par lui (source MANUAL) ou corrigé par l'équipe (DISPATCH).
export async function setDriverStatus(prisma: PrismaClient, driverId: string, body: unknown, by: { source: "MANUAL" | "DISPATCH"; byName: string | null }, now = new Date()) {
  const parsed = driverInput.safeParse(body);
  if (!parsed.success) throw new PresenceError(400, firstError(parsed.error));
  const { status, note } = parsed.data;
  let minutes = parsed.data.minutes;
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { id: true, name: true, online: true, employment: true } });
  if (!driver) throw new PresenceError(404, "Livreur introuvable");
  const subject = `driver:${driverId}`;
  if (status === "PAUSE") {
    minutes ??= 30;
    if (minutes > PAUSE_MAX_MIN) throw new PresenceError(400, `Une pause dure ${PAUSE_MAX_MIN} minutes au plus`);
  }
  if (status === "TRAFFIC") {
    const busy = await prisma.order.count({ where: { driverId, ...busyOrderWhere(now) } });
    if (!busy) throw new PresenceError(400, "« Bouchon / retard » sert pendant une course");
  }
  if (status === "END_OF_SHIFT") {
    // Fin de service : hors ligne, comme le bouton du même nom ; un salarié rend sa moto (gardée s'il a une course).
    await prisma.driver.update({ where: { id: driverId }, data: { online: false, autoOfflineAt: null } });
    if (driver.employment === "STAFF") await releaseAtEndOfShift(prisma, driverId, now).catch(() => false);
    await savePresence(prisma, subject, null, { source: by.source, byName: by.byName }, now);
    await prisma.teamPresenceEvent.create({ data: { subject, status: "END_OF_SHIFT", source: by.source, byName: by.byName, createdAt: now } });
    await postBot(prisma, botLine(driver.name, "END_OF_SHIFT", null, null, by), TEAM_BOT, now);
    return;
  }
  if (status && !driver.online) throw new PresenceError(400, "Passez d'abord en ligne");
  await savePresence(prisma, subject, status, { minutes, note, source: by.source, byName: by.byName }, now);
  await postBot(prisma, botLine(driver.name, status, minutes ? new Date(now.getTime() + minutes * 60_000) : null, note ?? null, by), TEAM_BOT, now);
}

const TEAM_BOT = "team";
// Message automatique du fil « Équipe » : « Kofi : En pause jusqu'à 12 h 30 », « Emefa a mis Kofi : Panne ».
function botLine(name: string, status: string | null, until: Date | null, note: string | null, by: { source: "MANUAL" | "DISPATCH"; byName: string | null }) {
  const label = status ? ((DRIVER_MANUAL as Record<string, StatusDef>)[status]?.label ?? (STAFF_STATUSES as Record<string, StatusDef>)[status]?.label ?? status) : "Retour au statut automatique";
  const who = by.source === "DISPATCH" && by.byName ? `${by.byName} a mis ${name}` : name;
  return `${who} : ${label}${until ? ` jusqu'à ${hhmm(until)}` : ""}${note ? ` (${note})` : ""}`;
}

// Statut d'un membre du bureau (le sien).
export async function setStaffStatus(prisma: PrismaClient, subject: string, body: unknown, byName: string | null, now = new Date()) {
  const parsed = staffInput.safeParse(body);
  if (!parsed.success) throw new PresenceError(400, firstError(parsed.error));
  await savePresence(prisma, subject, parsed.data.status, { minutes: parsed.data.minutes, note: parsed.data.note, source: "MANUAL", byName }, now);
  if (byName && parsed.data.status) {
    const until = parsed.data.minutes ? new Date(now.getTime() + parsed.data.minutes * 60_000) : null;
    await postBot(prisma, botLine(byName, parsed.data.status, until, parsed.data.note ?? null, { source: "MANUAL", byName }), TEAM_BOT, now);
  }
}

// Historique du jour d'un sujet : statuts choisis ou corrigés, et pour un livreur ses courses récupérées et livrées.
export async function dayHistory(prisma: PrismaClient, subject: string, now = new Date()) {
  const from = startOfDay(now);
  const events = await prisma.teamPresenceEvent.findMany({ where: { subject, createdAt: { gte: from } }, orderBy: { createdAt: "desc" }, take: 100 });
  const out: { at: Date; kind: string; label: string; byName: string | null }[] = events.map((e) => ({
    at: e.createdAt,
    kind: e.source,
    label: e.status === "CLEAR" ? "Retour au statut automatique" : `${(DRIVER_MANUAL as Record<string, StatusDef>)[e.status]?.label ?? (STAFF_STATUSES as Record<string, StatusDef>)[e.status]?.label ?? e.status}${e.until ? ` jusqu'à ${hhmm(e.until)}` : ""}${e.note ? ` · ${e.note}` : ""}`,
    byName: e.source === "DISPATCH" ? e.byName : null,
  }));
  if (subject.startsWith("driver:")) {
    const driverId = subject.slice("driver:".length);
    const orders = await prisma.order.findMany({
      where: { driverId, OR: [{ pickedUpAt: { gte: from } }, { deliveredAt: { gte: from } }] },
      select: { code: true, pickedUpAt: true, deliveredAt: true },
      take: 100,
    });
    for (const o of orders) {
      if (o.pickedUpAt && o.pickedUpAt >= from) out.push({ at: o.pickedUpAt, kind: "COURSE", label: `Récupéré ${o.code}`, byName: null });
      if (o.deliveredAt && o.deliveredAt >= from) out.push({ at: o.deliveredAt, kind: "COURSE", label: `Livré ${o.code}`, byName: null });
    }
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

const hhmm = (d: Date) => `${String(d.getUTCHours()).padStart(2, "0")} h ${String(d.getUTCMinutes()).padStart(2, "0")}`;

const SUBJECT = /^(driver|staff):[A-Za-z0-9_-]{1,64}$/;

function sendError(res: Response, e: unknown) {
  if (e instanceof PresenceError) {
    res.status(e.status).json({ error: e.message });
    return;
  }
  throw e;
}

// Ce que l'appli montre pour choisir un statut.
export function statusOptions(kind: "DRIVER" | "STAFF", role?: TeamRole) {
  if (kind === "DRIVER") return { manual: Object.entries(DRIVER_MANUAL).map(([key, d]) => ({ key, label: d.label, tone: d.tone, blocksOffers: d.blocks })), pauseMinutes: PAUSE_MINUTES };
  const suggested = role ? suggestedFor(role) : STAFF_COMMON;
  return { manual: Object.entries(STAFF_STATUSES).map(([key, d]) => ({ key, label: d.label, tone: d.tone, suggested: suggested.includes(key as StaffStatus) })) };
}

// Rôles de l'équipe qui corrigent le statut d'un livreur.
export const CORRECTOR_ROLES: TeamRole[] = ["DIRECTOR", "DEPUTY", "MANAGER", "DISPATCHER"];

// Routes de l'admin (/api/admin/equipe…), ouvertes à tous les rôles (voir COMMON_ROUTES dans src/team.ts).
export function teamBoardAdminRoutes(router: Router, prisma: PrismaClient, secret: string) {
  const staffOf = (res: Response) => res.locals.staff as Staff;
  const subjectOf = (s: Staff) => `staff:${s.id ?? "admin"}`;
  router.get("/equipe", async (_req, res) => {
    const staff = staffOf(res);
    const members = await buildBoard(prisma, { kind: "STAFF", role: staff.role });
    const mine = await prisma.teamPresence.findUnique({ where: { subject: subjectOf(staff) } });
    res.json({ counts: boardCounts(members), members, me: { subject: subjectOf(staff), status: staffStatus(mine), options: statusOptions("STAFF", staff.role), canCorrect: CORRECTOR_ROLES.includes(staff.role) } });
  });
  // Ticket temps réel du seul membre connecté (pas le canal de toute l'équipe) : le montre en ligne sur l'écran
  // technique depuis les rôles sans /realtime (RH, secrétariat, terrain…) et l'onglet Bureau de l'appli Équipe.
  router.get("/equipe/realtime", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ ticket: issueLiveTicket(secret, [`admin:${staffOf(res).id ?? "admin"}`]) });
  });
  router.post("/equipe/status", async (req, res) => {
    const staff = staffOf(res);
    try {
      await setStaffStatus(prisma, subjectOf(staff), req.body, staff.name);
      res.json({ ok: true });
    } catch (e) {
      sendError(res, e);
    }
  });
  router.post("/equipe/drivers/:id/status", async (req: Request, res) => {
    const staff = staffOf(res);
    if (!CORRECTOR_ROLES.includes(staff.role)) {
      res.status(403).json({ error: "Réservé à la répartition et à la direction" });
      return;
    }
    try {
      await setDriverStatus(prisma, String(req.params.id), req.body, { source: "DISPATCH", byName: staff.name });
      res.json({ ok: true });
    } catch (e) {
      sendError(res, e);
    }
  });
  router.get("/equipe/history/:subject", async (req, res) => {
    const subject = String(req.params.subject);
    if (!SUBJECT.test(subject)) {
      res.status(400).json({ error: "Membre inconnu" });
      return;
    }
    res.json({ events: await dayHistory(prisma, subject) });
  });
}

// Routes de l'appli livreur (/api/livreur/equipe…). Le statut à la main est ouvert à tous les livreurs ; le tableau
// et l'historique des collègues, aux salariés seulement (appli Équipe).
export function teamBoardDriverRoutes(router: Router, prisma: PrismaClient) {
  const driverId = (res: Response) => res.locals.driverId as string;
  const isStaff = async (id: string) => (await prisma.driver.findUnique({ where: { id }, select: { employment: true } }))?.employment === "STAFF";
  router.get("/equipe/status", async (_req, res) => {
    const id = driverId(res);
    const board = await buildBoard(prisma, { kind: "DRIVER", id });
    const me = board.find((m) => m.subject === `driver:${id}`);
    res.json({ status: me?.status ?? null, options: statusOptions("DRIVER") });
  });
  router.post("/equipe/status", async (req, res) => {
    try {
      await setDriverStatus(prisma, driverId(res), req.body, { source: "MANUAL", byName: null });
      res.json({ ok: true });
    } catch (e) {
      sendError(res, e);
    }
  });
  router.get("/equipe", async (_req, res) => {
    const id = driverId(res);
    if (!(await isStaff(id))) {
      res.status(403).json({ error: "Le tableau de l'équipe est dans l'appli Équipe, pour les livreurs salariés" });
      return;
    }
    const members = await buildBoard(prisma, { kind: "DRIVER", id });
    res.json({ counts: boardCounts(members), members, me: { subject: `driver:${id}`, options: statusOptions("DRIVER") } });
  });
  router.get("/equipe/history/:subject", async (req, res) => {
    const subject = String(req.params.subject);
    if (!SUBJECT.test(subject)) {
      res.status(400).json({ error: "Membre inconnu" });
      return;
    }
    if (subject !== `driver:${driverId(res)}` && !(await isStaff(driverId(res)))) {
      res.status(403).json({ error: "Réservé aux livreurs salariés" });
      return;
    }
    res.json({ events: await dayHistory(prisma, subject) });
  });
}

