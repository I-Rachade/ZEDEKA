import { Router, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "./notify.js";
import { isTableToken, waiterOf, zoneAvailability } from "./tables.js";
import { firstError } from "./util.js";

// Sonnerie de table : le client assis scanne le QR code de sa table et appelle le serveur, demande l'addition ou
// écrit une courte demande. L'espace restaurant sonne (bandeau, alarme, push) jusqu'à ce qu'un membre de l'équipe
// réponde « J'arrive » ; le client le voit sur son téléphone. Sans réponse, la sonnerie est relancée.

// SERVICE : un service de la zone de la table (ex. Glaçons), ajouté par le gérant ou Zedeka (28 décembre 2026).
export const CALL_KINDS = ["WAITER", "BILL", "OTHER", "SERVICE"] as const;
export type CallKind = (typeof CALL_KINDS)[number];
export const CALL_PAYMENTS = ["CASH", "MOBILE_MONEY"] as const;

// Un nouvel appui du client ne fait resonner qu'après 30 s (appuis répétés, enfants qui jouent avec le bouton).
export const CALL_COOLDOWN_MS = 30_000;
// Sans « J'arrive » au bout de 2 min : relance (plus forte) dans l'espace restaurant.
export const CALL_REMIND_MS = 2 * 60_000;
// Un appel oublié se ferme tout seul au bout de 15 min (le client peut sonner à nouveau).
export const CALL_EXPIRE_MS = 15 * 60_000;

const ACTIVE = ["OPEN", "ACK"];

const KIND_LABEL: Record<CallKind, string> = { WAITER: "Appel serveur", BILL: "Addition", OTHER: "Demande", SERVICE: "Service" };
const PAYMENT_LABEL: Record<string, string> = { CASH: "espèces", MOBILE_MONEY: "mobile money" };

type CallRow = {
  id: string;
  tableNumber: number;
  kind: string;
  payment: string | null;
  note: string | null;
  serviceName: string | null;
  waiterId: string | null;
  status: string;
  rungAt: Date;
  remindedAt: Date | null;
  ackAt: Date | null;
  ackBy: string | null;
  doneAt: Date | null;
  createdAt: Date;
};

// Texte court de l'appel, pour la notification et le bandeau : « Addition (espèces) », « Demande : de l'eau ».
export function callLabel(c: Pick<CallRow, "kind" | "payment" | "note"> & { serviceName?: string | null }): string {
  const base = c.kind === "SERVICE" && c.serviceName ? c.serviceName : (KIND_LABEL[c.kind as CallKind] ?? KIND_LABEL.WAITER);
  if (c.kind === "BILL" && c.payment) return `${base} (${PAYMENT_LABEL[c.payment] ?? c.payment})`;
  if (c.note) return `${base} : ${c.note}`;
  return base;
}

const isLive = (c: Pick<CallRow, "status" | "rungAt">, now: number) => ACTIVE.includes(c.status) && now - c.rungAt.getTime() < CALL_EXPIRE_MS;

// Ce que le client voit : pas le nom complet du serveur, seulement son prénom (rien pour le gérant).
function clientView(c: CallRow | null, now: number) {
  if (!c || !isLive(c, now)) return null;
  return { id: c.id, kind: c.kind, payment: c.payment, note: c.note, serviceName: c.serviceName, status: c.status, rungAt: c.rungAt, ackAt: c.ackAt, ackBy: c.ackBy?.split(" ")[0] ?? null, canRingAgainAt: new Date(c.rungAt.getTime() + CALL_COOLDOWN_MS) };
}

export const callInput = z
  .object({
    kind: z.enum(CALL_KINDS),
    payment: z.enum(CALL_PAYMENTS).nullish(),
    note: z.string().trim().max(120, "120 caractères au maximum").nullish(),
    serviceId: z.string().min(1).max(40).nullish(),
  })
  .transform((v) => ({
    kind: v.kind,
    payment: v.kind === "BILL" ? (v.payment ?? null) : null,
    // Un mot facultatif accompagne un service (« pour 4 verres »).
    note: (v.kind === "OTHER" || v.kind === "SERVICE") && v.note ? v.note : null,
    serviceId: v.kind === "SERVICE" ? (v.serviceId ?? null) : null,
  }))
  .refine((v) => v.kind !== "OTHER" || Boolean(v.note), { message: "Écrivez votre demande" })
  .refine((v) => v.kind !== "SERVICE" || Boolean(v.serviceId), { message: "Choisissez un service" });

async function tableOf(prisma: PrismaClient, token: string) {
  if (!isTableToken(token)) return null;
  const t = await prisma.restaurantTable.findUnique({
    where: { token },
    select: {
      id: true,
      number: true,
      restaurantId: true,
      waiterId: true,
      zone: { select: { id: true, name: true, waiterId: true, openMode: true, openUntil: true, openingHours: true } },
      restaurant: { select: { active: true, deletedAt: true, tableCallsEnabled: true, temporarilyClosed: true, closedUntil: true, openingHours: true } },
    },
  });
  return t && t.restaurant.active && !t.restaurant.deletedAt ? t : null;
}

// Restaurant fermé ou zone hors service : pas d'appel (défaut corrigé le 28 décembre 2026, on pouvait sonner restaurant
// fermé). Une zone ouverte à part (bar de nuit) sonne même restaurant fermé.
const tableOpen = (t: NonNullable<Awaited<ReturnType<typeof tableOf>>>, now: number) => zoneAvailability(t.restaurant, t.zone, new Date(now));

// Serveurs et serveuses actifs du restaurant (appareils abonnés sous « restaurant-waiter », sujet : leur identifiant).
const waitersOf = async (prisma: PrismaClient, restaurantId: string) =>
  (await prisma.restaurantStaff.findMany({ where: { restaurantId, role: "WAITER", active: true }, select: { id: true } })).map((w) => w.id);

const latestActive = (prisma: PrismaClient, tableId: string) =>
  prisma.tableCall.findFirst({ where: { tableId, status: { in: ACTIVE } }, orderBy: { rungAt: "desc" } }) as Promise<CallRow | null>;

type RingCall = Pick<CallRow, "id" | "tableNumber" | "kind" | "payment" | "note" | "serviceName" | "waiterId">;

// Qui sonne : le serveur attribué à la table (ou à sa zone) sur ses appareils. Sans serveur attribué, sans appareil
// du serveur, ou à la relance de 2 min sans réponse : tout le restaurant (appareils du restaurant et des serveurs).
async function ringRestaurant(prisma: PrismaClient, notifier: Notifier, restaurantId: string, c: RingCall, again = false) {
  const payload = {
    title: `${again ? "Toujours en attente : " : ""}Table ${c.tableNumber}`,
    body: callLabel(c),
    url: "/restaurant/mes-tables",
    tag: `table-call-${c.id}`,
    alarm: true,
  };
  if (c.waiterId && !again) {
    const sent = await notifier.push("restaurant-waiter", c.waiterId, payload);
    if (sent > 0) return sent;
  }
  const waiters = await waitersOf(prisma, restaurantId);
  const counts = await Promise.all([notifier.push("restaurant", restaurantId, { ...payload, url: "/restaurant/commandes" }), ...waiters.map((w) => notifier.push("restaurant-waiter", w, payload))]);
  return counts.reduce((a, b) => a + b, 0);
}

// --- Côté client : /api/tables/:token/call (public, le lien du QR code est secret) ---

export function tableCallPublicRouter(prisma: PrismaClient, notifier: Notifier, clock: () => number = Date.now) {
  const router = Router();

  const resolve = async (req: Request, res: Response) => {
    const table = await tableOf(prisma, String(req.params.token));
    if (!table) res.status(404).json({ error: "Table introuvable" });
    return table;
  };

  router.get("/tables/:token/call", async (req, res) => {
    const table = await resolve(req, res);
    if (!table) return;
    const open = tableOpen(table, clock());
    res.json({ enabled: table.restaurant.tableCallsEnabled, open: open.open, reason: open.reason, call: clientView(await latestActive(prisma, table.id), clock()) });
  });

  router.post("/tables/:token/call", async (req, res) => {
    const table = await resolve(req, res);
    if (!table) return;
    if (!table.restaurant.tableCallsEnabled) {
      res.status(409).json({ error: "La sonnerie n'est pas activée dans ce restaurant : faites signe au serveur." });
      return;
    }
    const now = clock();
    const open = tableOpen(table, now);
    if (!open.open) {
      res.status(409).json({ error: open.reason ?? "Le restaurant est fermé." });
      return;
    }
    const parsed = callInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    // Service demandé : il doit être proposé dans la zone de la table (son nom est copié sur l'appel).
    const { serviceId, ...input } = parsed.data;
    let serviceName: string | null = null;
    if (serviceId) {
      const service = table.zone ? await prisma.zoneService.findFirst({ where: { id: serviceId, zoneId: table.zone.id }, select: { name: true } }) : null;
      if (!service) {
        res.status(404).json({ error: "Ce service n'est plus proposé" });
        return;
      }
      serviceName = service.name;
    }
    const waiterId = waiterOf(table);
    const fields = { ...input, serviceName, waiterId };
    const current = await latestActive(prisma, table.id);
    // Un seul appel ouvert par table : un nouvel appui met à jour le motif et refait sonner (après 30 s).
    if (current && isLive(current, now)) {
      if (now - current.rungAt.getTime() < CALL_COOLDOWN_MS) {
        res.json({ call: clientView(current, now), rang: false });
        return;
      }
      const updated = (await prisma.tableCall.update({
        where: { id: current.id },
        data: { ...fields, status: "OPEN", rungAt: new Date(now), remindedAt: null, ackAt: null, ackBy: null },
      })) as CallRow;
      await ringRestaurant(prisma, notifier, table.restaurantId, updated);
      res.json({ call: clientView(updated, now), rang: true });
      return;
    }
    // Appel oublié (plus de 15 min) : fermé avant d'en ouvrir un nouveau.
    if (current) await prisma.tableCall.update({ where: { id: current.id }, data: { status: "EXPIRED" } });
    const call = (await prisma.tableCall.create({
      data: { ...fields, restaurantId: table.restaurantId, tableId: table.id, tableNumber: table.number, rungAt: new Date(now), createdAt: new Date(now) },
    })) as CallRow;
    await ringRestaurant(prisma, notifier, table.restaurantId, call);
    res.status(201).json({ call: clientView(call, now), rang: true });
  });

  // Le client annule (« finalement, c'est bon »).
  router.delete("/tables/:token/call", async (req, res) => {
    const table = await resolve(req, res);
    if (!table) return;
    await prisma.tableCall.updateMany({ where: { tableId: table.id, status: { in: ACTIVE } }, data: { status: "DONE", doneAt: new Date(clock()) } });
    res.status(204).end();
  });

  return router;
}

// Appels de table en cours d'un restaurant, tels que l'alarme les montre (aussi lus par /api/restaurant/pulse).
// Un serveur (waiterId) ne voit que les appels de ses tables et ceux des tables sans serveur.
// mine : appel pour la personne connectée (le sien, ou sans serveur) ; les autres écrans ne sonnent pour l'appel d'un
// serveur qu'après la relance de 2 min sans réponse.
export async function activeTableCalls(prisma: PrismaClient, restaurantId: string, now: number, waiterId: string | null = null) {
  const calls = (await prisma.tableCall.findMany({
    where: { restaurantId, status: { in: ACTIVE }, rungAt: { gte: new Date(now - CALL_EXPIRE_MS) }, ...(waiterId ? { OR: [{ waiterId }, { waiterId: null }] } : {}) },
    orderBy: { rungAt: "asc" },
  })) as CallRow[];
  const ids = [...new Set(calls.map((c) => c.waiterId).filter((id): id is string => Boolean(id)))];
  const names = new Map(ids.length ? (await prisma.restaurantStaff.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((w) => [w.id, w.name]) : []);
  return calls.map((c) => ({
    id: c.id,
    tableNumber: c.tableNumber,
    kind: c.kind,
    payment: c.payment,
    note: c.note,
    serviceName: c.serviceName,
    status: c.status,
    label: callLabel(c),
    rungAt: c.rungAt,
    ackAt: c.ackAt,
    ackBy: c.ackBy,
    reminded: Boolean(c.remindedAt),
    waiterId: c.waiterId,
    waiterName: c.waiterId ? (names.get(c.waiterId) ?? null) : null,
    mine: !c.waiterId || c.waiterId === waiterId,
  }));
}

// --- Côté restaurant : /api/restaurant/table-calls (gérant, manageuse et caissière) ---

// waiterOfActor : identifiant du serveur connecté (null pour les autres rôles) ; il ne voit et ne prend que ses appels.
export function tableCallPanelRouter(
  prisma: PrismaClient,
  restaurantOf: (res: Response) => string,
  actorName: (res: Response) => string,
  clock: () => number = Date.now,
  waiterOfActor: (res: Response) => string | null = () => null,
) {
  const router = Router();

  router.get("/", async (_req, res) => {
    const now = clock();
    const weekAgo = new Date(now - 7 * 86_400_000);
    const [calls, answered] = await Promise.all([
      activeTableCalls(prisma, restaurantOf(res), now, waiterOfActor(res)),
      prisma.tableCall.findMany({ where: { restaurantId: restaurantOf(res), ackAt: { not: null }, createdAt: { gte: weekAgo } }, select: { rungAt: true, ackAt: true }, take: 500 }),
    ]);
    // Temps moyen de réponse sur 7 jours (de la dernière sonnerie à « J'arrive »).
    const waits = answered.map((c) => c.ackAt!.getTime() - c.rungAt.getTime()).filter((ms) => ms >= 0);
    const avgResponseSec = waits.length ? Math.round(waits.reduce((s, ms) => s + ms, 0) / waits.length / 1000) : null;
    res.json({
      calls,
      stats: { answered: waits.length, avgResponseSec },
    });
  });

  const move = (to: "ACK" | "DONE") => async (req: Request, res: Response) => {
    const now = new Date(clock());
    const from = to === "ACK" ? ["OPEN"] : ACTIVE;
    const data = to === "ACK" ? { status: "ACK", ackAt: now, ackBy: actorName(res) || null } : { status: "DONE", doneAt: now };
    const waiter = waiterOfActor(res);
    const mine = waiter ? { OR: [{ waiterId: waiter }, { waiterId: null }] } : {};
    const { count } = await prisma.tableCall.updateMany({ where: { id: String(req.params.id), restaurantId: restaurantOf(res), status: { in: from }, ...mine }, data });
    if (!count) {
      const exists = await prisma.tableCall.findFirst({ where: { id: String(req.params.id), restaurantId: restaurantOf(res), ...mine }, select: { id: true } });
      // Déjà pris par un collègue ou fermé par le client : rien à faire, la liste se met à jour.
      res.status(exists ? 409 : 404).json({ error: exists ? "Cet appel a déjà été pris en charge" : "Appel introuvable" });
      return;
    }
    res.status(204).end();
  };
  router.post("/:id/ack", move("ACK"));
  router.post("/:id/done", move("DONE"));

  return router;
}

// --- Boucle d'une minute (worker.ts) : relance des appels sans réponse, fermeture des appels oubliés ---

export async function remindTableCalls(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const expired = await prisma.tableCall.updateMany({ where: { status: { in: ACTIVE }, rungAt: { lt: new Date(now.getTime() - CALL_EXPIRE_MS) } }, data: { status: "EXPIRED" } });
  const late = (await prisma.tableCall.findMany({
    where: { status: "OPEN", remindedAt: null, rungAt: { lt: new Date(now.getTime() - CALL_REMIND_MS) } },
    select: { id: true, restaurantId: true, tableNumber: true, kind: true, payment: true, note: true, serviceName: true, waiterId: true },
  })) as (RingCall & { restaurantId: string })[];
  for (const c of late) {
    // Marqué d'abord : une seule relance même si deux boucles tournent en même temps.
    const { count } = await prisma.tableCall.updateMany({ where: { id: c.id, remindedAt: null, status: "OPEN" }, data: { remindedAt: now } });
    // Relance : tout le restaurant sonne, même si un serveur était attribué.
    if (count) await ringRestaurant(prisma, notifier, c.restaurantId, c, true);
  }
  return { expired: expired.count, reminded: late.length };
}
