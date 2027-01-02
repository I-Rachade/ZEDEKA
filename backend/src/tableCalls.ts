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
// Relance par défaut sans « J'arrive » (réglable par restaurant, 28 décembre 2026) : les collègues du serveur sonnent
// au bout de 2 min, puis le gérant et la manageuse au bout de 4 min.
export const CALL_REMIND_MS = 2 * 60_000;
export const CALL_HELP_MIN = 2;
export const CALL_MANAGER_MIN = 4;
export const CALL_HELP_SCOPES = ["ZONE", "ALL"] as const;
// Un appel oublié se ferme tout seul au bout de 15 min (le client peut sonner à nouveau).
export const CALL_EXPIRE_MS = 15 * 60_000;

const ACTIVE = ["OPEN", "ACK"];

// SERVE : appel lancé par la cuisine, plat prêt à porter à la table (demande du 30/12) ; le client ne le voit pas.
export const SERVE_KIND = "SERVE";
const KIND_LABEL: Record<string, string> = { WAITER: "Appel serveur", BILL: "Addition", OTHER: "Demande", SERVICE: "Service", SERVE: "Plat prêt à servir" };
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
  openSince?: Date | null;
  escalatedAt?: Date | null;
  helpZoneId?: string | null;
  sentBy?: string | null;
  ackAt: Date | null;
  ackBy: string | null;
  ackEtaMin?: number | null;
  doneAt: Date | null;
  createdAt: Date;
};

// Texte court de l'appel, pour la notification et le bandeau : « Addition (espèces) », « Demande : de l'eau ».
export function callLabel(c: Pick<CallRow, "kind" | "payment" | "note"> & { serviceName?: string | null }): string {
  if (c.kind === SERVE_KIND) return c.note ? `${KIND_LABEL.SERVE} (${c.note})` : KIND_LABEL.SERVE;
  const base = c.kind === "SERVICE" && c.serviceName ? c.serviceName : (KIND_LABEL[c.kind] ?? KIND_LABEL.WAITER);
  if (c.kind === "BILL" && c.payment) return `${base} (${PAYMENT_LABEL[c.payment] ?? c.payment})`;
  if (c.note) return `${base} : ${c.note}`;
  return base;
}

const isLive = (c: Pick<CallRow, "status" | "rungAt">, now: number) => ACTIVE.includes(c.status) && now - c.rungAt.getTime() < CALL_EXPIRE_MS;

// Ce que le client voit : aucun nom (2 janvier 2027, demande de Rachade : « Votre serveur arrive », pas le prénom).
// Le nom de celui qui répond reste dans l'appli du restaurant.
function clientView(c: CallRow | null, now: number) {
  if (!c || !isLive(c, now)) return null;
  // reminded : un collègue est prévenu ; escalated : le responsable aussi (le client est rassuré, rien de plus).
  return {
    id: c.id,
    kind: c.kind,
    payment: c.payment,
    note: c.note,
    serviceName: c.serviceName,
    status: c.status,
    rungAt: c.rungAt,
    ackAt: c.ackAt,
    ackBy: null,
    // « J'arrive dans 2 min » : l'heure d'arrivée annoncée (null : tout de suite).
    etaAt: c.status === "ACK" && c.ackAt && c.ackEtaMin ? new Date(c.ackAt.getTime() + c.ackEtaMin * 60_000) : null,
    reminded: c.status === "OPEN" && Boolean(c.remindedAt),
    escalated: c.status === "OPEN" && Boolean(c.escalatedAt),
    canRingAgainAt: new Date(c.rungAt.getTime() + CALL_COOLDOWN_MS),
  };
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
  prisma.tableCall.findFirst({ where: { tableId, status: { in: ACTIVE }, kind: { not: SERVE_KIND } }, orderBy: { rungAt: "desc" } }) as Promise<CallRow | null>;

type RingCall = Pick<CallRow, "id" | "tableNumber" | "kind" | "payment" | "note" | "serviceName" | "waiterId">;

const payloadOf = (c: RingCall, title: string, body = callLabel(c)) => ({ title, body, url: "/restaurant/mes-tables", tag: `table-call-${c.id}`, alarm: true });

// Toute l'équipe : appareils du restaurant (gérant, manageuse, caisse) et serveurs (sauf ceux de « except »).
async function ringEveryone(prisma: PrismaClient, notifier: Notifier, restaurantId: string, c: RingCall, title: string, except: string[] = [], body?: string) {
  const payload = payloadOf(c, title, body);
  const waiters = (await waitersOf(prisma, restaurantId)).filter((w) => !except.includes(w));
  const counts = await Promise.all([notifier.push("restaurant", restaurantId, { ...payload, url: "/restaurant/commandes" }), ...waiters.map((w) => notifier.push("restaurant-waiter", w, payload))]);
  return counts.reduce((a, b) => a + b, 0);
}

// Première sonnerie : le serveur attribué à la table (ou à sa zone) sur ses appareils. Sans serveur attribué ou sans
// appareil du serveur : tout le restaurant.
async function ringRestaurant(prisma: PrismaClient, notifier: Notifier, restaurantId: string, c: RingCall) {
  const title = `Table ${c.tableNumber}`;
  if (c.waiterId) {
    const sent = await notifier.push("restaurant-waiter", c.waiterId, payloadOf(c, title));
    if (sent > 0) return sent;
  }
  return ringEveryone(prisma, notifier, restaurantId, c, title);
}

// Collègues du serveur à prévenir à la relance : ceux de la même zone (zone ou table de la zone attribuée), sinon tous
// les autres serveurs actifs. helpZoneId : la zone si on s'en tient à ses collègues, vide sinon.
async function helpersOf(prisma: PrismaClient, restaurantId: string, waiterId: string, zoneId: string | null, scope: string) {
  const base = { restaurantId, role: "WAITER" as const, active: true, id: { not: waiterId } };
  if (scope !== "ALL" && zoneId) {
    const near = await prisma.restaurantStaff.findMany({ where: { ...base, OR: [{ zones: { some: { id: zoneId } } }, { tables: { some: { zoneId } } }] }, select: { id: true } });
    if (near.length) return { ids: near.map((w) => w.id), helpZoneId: zoneId as string | null };
  }
  const all = await prisma.restaurantStaff.findMany({ where: base, select: { id: true } });
  return { ids: all.map((w) => w.id), helpZoneId: null as string | null };
}

const firstName = (name: string | null | undefined) => (name === "le gérant" ? name : (name?.split(" ")[0] ?? null));

// Zones d'un serveur : celles qui lui sont attribuées et celles d'une de ses tables.
export async function waiterZoneIds(prisma: PrismaClient, restaurantId: string, waiterId: string) {
  const zones = await prisma.tableZone.findMany({ where: { restaurantId, OR: [{ waiterId }, { tables: { some: { waiterId } } }] }, select: { id: true } });
  return zones.map((z) => z.id);
}

// Appels qu'un serveur voit et peut prendre : les siens, ceux sans serveur, et en renfort ceux d'un collègue qui ne
// répond pas (relance pour sa zone ou pour tous, ou responsable déjà prévenu : toute l'équipe).
export const waiterCallsWhere = (waiterId: string, zoneIds: string[]) => ({
  OR: [
    { waiterId },
    { waiterId: null },
    { remindedAt: { not: null }, helpZoneId: null },
    ...(zoneIds.length ? [{ remindedAt: { not: null }, helpZoneId: { in: zoneIds } }] : []),
    { escalatedAt: { not: null } },
  ],
});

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
      // Toujours sans réponse : l'attente continue (relances gardées, le compteur ne repart pas de zéro) et tous ceux
      // déjà prévenus resonnent. Après un « J'arrive » : nouvelle attente, depuis le début.
      const waiting = current.status === "OPEN";
      const updated = (await prisma.tableCall.update({
        where: { id: current.id },
        data: waiting
          ? { ...fields, waiterId: current.waiterId ?? waiterId, rungAt: new Date(now), openSince: current.openSince ?? current.rungAt }
          : { ...fields, status: "OPEN", rungAt: new Date(now), openSince: new Date(now), remindedAt: null, escalatedAt: null, helpZoneId: null, sentBy: null, ackAt: null, ackBy: null, ackEtaMin: null },
      })) as CallRow;
      if (waiting && updated.escalatedAt) await ringEveryone(prisma, notifier, table.restaurantId, updated, `Toujours en attente : Table ${updated.tableNumber}`);
      else if (waiting && updated.remindedAt && updated.waiterId) {
        const payload = payloadOf(updated, `Toujours en attente : Table ${updated.tableNumber}`);
        const helpers = await helpersOf(prisma, table.restaurantId, updated.waiterId, updated.helpZoneId ?? null, updated.helpZoneId ? "ZONE" : "ALL");
        await Promise.all([updated.waiterId, ...helpers.ids].map((w) => notifier.push("restaurant-waiter", w, payload)));
      } else await ringRestaurant(prisma, notifier, table.restaurantId, updated);
      res.json({ call: clientView(updated, now), rang: true });
      return;
    }
    // Appel oublié (plus de 15 min) : fermé avant d'en ouvrir un nouveau.
    if (current) await prisma.tableCall.update({ where: { id: current.id }, data: { status: "EXPIRED" } });
    const call = (await prisma.tableCall.create({
      data: { ...fields, restaurantId: table.restaurantId, tableId: table.id, tableNumber: table.number, rungAt: new Date(now), openSince: new Date(now), createdAt: new Date(now) },
    })) as CallRow;
    await ringRestaurant(prisma, notifier, table.restaurantId, call);
    res.status(201).json({ call: clientView(call, now), rang: true });
  });

  // Le client annule (« finalement, c'est bon »).
  router.delete("/tables/:token/call", async (req, res) => {
    const table = await resolve(req, res);
    if (!table) return;
    await prisma.tableCall.updateMany({ where: { tableId: table.id, status: { in: ACTIVE }, kind: { not: SERVE_KIND } }, data: { status: "DONE", doneAt: new Date(clock()) } });
    res.status(204).end();
  });

  return router;
}

// Appels de table en cours d'un restaurant, tels que l'alarme les montre (aussi lus par /api/restaurant/pulse).
// Un serveur (waiterId) ne voit que les appels de ses tables, ceux des tables sans serveur et, en renfort, ceux d'un
// collègue qui ne répond pas (waiterCallsWhere).
// mine : appel pour la personne connectée (le sien, ou sans serveur) ; help : renfort pour un collègue ;
// ring : l'écran de cette personne sonne (le sien ; un renfort chez un serveur ; chez le gérant, quand il est prévenu).
export async function activeTableCalls(prisma: PrismaClient, restaurantId: string, now: number, waiterId: string | null = null) {
  const scope = waiterId ? waiterCallsWhere(waiterId, await waiterZoneIds(prisma, restaurantId, waiterId)) : {};
  const calls = (await prisma.tableCall.findMany({
    where: { restaurantId, status: { in: ACTIVE }, rungAt: { gte: new Date(now - CALL_EXPIRE_MS) }, ...scope },
    orderBy: { rungAt: "asc" },
  })) as CallRow[];
  const ids = [...new Set(calls.map((c) => c.waiterId).filter((id): id is string => Boolean(id)))];
  const names = new Map(ids.length ? (await prisma.restaurantStaff.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((w) => [w.id, w.name]) : []);
  return calls.map((c) => {
    const mine = !c.waiterId || c.waiterId === waiterId;
    const reminded = Boolean(c.remindedAt);
    const escalated = Boolean(c.escalatedAt);
    return {
      id: c.id,
      tableNumber: c.tableNumber,
      kind: c.kind,
      payment: c.payment,
      note: c.note,
      serviceName: c.serviceName,
      status: c.status,
      label: callLabel(c),
      rungAt: c.rungAt,
      waitingSince: c.openSince ?? c.rungAt,
      ackAt: c.ackAt,
      ackBy: c.ackBy,
      reminded,
      escalated,
      sentBy: c.sentBy ?? null,
      waiterId: c.waiterId,
      waiterName: c.waiterId ? (names.get(c.waiterId) ?? null) : null,
      mine,
      help: !mine,
      // Plat prêt : seuls les serveurs sonnent ; la cuisine qui l'a lancé suit l'appel sur la fiche de la commande.
      ring: c.status === "OPEN" && (c.kind === SERVE_KIND ? Boolean(waiterId) : mine || (waiterId ? reminded : escalated)),
    };
  });
}

// --- Côté restaurant : /api/restaurant/table-calls (gérant, manageuse et caissière) ---

const sendInput = z.object({ waiterId: z.string().min(1).max(40) });

// waiterOfActor : identifiant du serveur connecté (null pour les autres rôles) ; il ne voit et ne prend que ses appels
// et les renforts pour un collègue.
export function tableCallPanelRouter(
  prisma: PrismaClient,
  restaurantOf: (res: Response) => string,
  actorName: (res: Response) => string,
  clock: () => number = Date.now,
  waiterOfActor: (res: Response) => string | null = () => null,
  notifier: Notifier | null = null,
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

  const visible = async (res: Response) => {
    const waiter = waiterOfActor(res);
    return waiter ? waiterCallsWhere(waiter, await waiterZoneIds(prisma, restaurantOf(res), waiter)) : {};
  };

  const move = (to: "ACK" | "DONE") => async (req: Request, res: Response) => {
    const now = new Date(clock());
    const from = to === "ACK" ? ["OPEN"] : ACTIVE;
    // Montre : « Dans 2 min » envoie etaMin (1 à 10) ; sans lui, le serveur arrive tout de suite.
    const eta = Number((req.body as { etaMin?: unknown } | undefined)?.etaMin);
    const ackEtaMin = Number.isInteger(eta) && eta >= 1 && eta <= 10 ? eta : null;
    const data = to === "ACK" ? { status: "ACK", ackAt: now, ackBy: actorName(res) || null, ackEtaMin } : { status: "DONE", doneAt: now };
    const mine = await visible(res);
    const { count } = await prisma.tableCall.updateMany({ where: { id: String(req.params.id), restaurantId: restaurantOf(res), status: { in: from }, ...mine }, data });
    if (!count) {
      const exists = await prisma.tableCall.findFirst({ where: { id: String(req.params.id), restaurantId: restaurantOf(res), ...mine }, select: { id: true } });
      // Déjà pris par un collègue ou fermé par le client : rien à faire, la liste se met à jour.
      res.status(exists ? 409 : 404).json({ error: exists ? "Cet appel a déjà été pris en charge" : "Appel introuvable" });
      return;
    }
    res.status(204).end();
  };
  // La cuisine prévient le serveur de la table qu'une commande sur place est prête (demande du 30/12). Il est prévenu
  // comme pour un appel de table (téléphone, montre), avec relance aux collègues puis au gérant s'il ne répond pas.
  // Un nouvel appui refait sonner (après 30 s) ; servie ou annulée, la commande ferme l'appel (closeServeCalls).
  router.post("/serve", async (req, res) => {
    if (waiterOfActor(res)) {
      res.status(403).json({ error: "Réservé à la cuisine, à la caisse et au gérant" });
      return;
    }
    const restaurantId = restaurantOf(res);
    const orderId = typeof req.body?.orderId === "string" ? req.body.orderId.slice(0, 40) : "";
    const order = await prisma.order.findFirst({ where: { id: orderId, restaurantId }, select: { code: true, status: true, tableNumber: true } });
    if (!order || order.tableNumber == null) {
      res.status(404).json({ error: "Commande à table introuvable" });
      return;
    }
    if (order.status !== "READY") {
      res.status(409).json({ error: "La commande n'est pas prête" });
      return;
    }
    const table = await prisma.restaurantTable.findFirst({
      where: { restaurantId, number: order.tableNumber },
      select: { id: true, number: true, waiterId: true, zone: { select: { waiterId: true } } },
    });
    if (!table) {
      res.status(404).json({ error: `La table ${order.tableNumber} n'existe pas dans vos tables` });
      return;
    }
    const now = clock();
    const current = (await prisma.tableCall.findFirst({
      where: { restaurantId, kind: SERVE_KIND, note: order.code, status: { in: ACTIVE } },
      orderBy: { rungAt: "desc" },
    })) as CallRow | null;
    let call: CallRow;
    if (current && isLive(current, now)) {
      if (now - current.rungAt.getTime() < CALL_COOLDOWN_MS) {
        res.json({ call: { id: current.id, status: current.status }, rang: false });
        return;
      }
      call = (await prisma.tableCall.update({
        where: { id: current.id },
        data: { status: "OPEN", rungAt: new Date(now), openSince: current.status === "OPEN" ? (current.openSince ?? current.rungAt) : new Date(now), ackAt: null, ackBy: null, ackEtaMin: null },
      })) as CallRow;
    } else {
      if (current) await prisma.tableCall.update({ where: { id: current.id }, data: { status: "EXPIRED" } });
      call = (await prisma.tableCall.create({
        data: { restaurantId, tableId: table.id, tableNumber: table.number, kind: SERVE_KIND, note: order.code, waiterId: waiterOf(table), rungAt: new Date(now), openSince: new Date(now), createdAt: new Date(now) },
      })) as CallRow;
    }
    if (notifier) await ringRestaurant(prisma, notifier, restaurantId, call);
    const waiter = call.waiterId ? await prisma.restaurantStaff.findUnique({ where: { id: call.waiterId }, select: { name: true } }) : null;
    res.status(current ? 200 : 201).json({ call: { id: call.id, status: call.status, waiterName: waiter?.name ?? null }, rang: true });
  });

  // Le serveur ne peut pas y aller (montre : « Un collègue ») : ses collègues sont prévenus tout de suite, comme la
  // relance automatique de 2 min (le gérant reste prévenu à 4 min si personne ne répond).
  router.post("/:id/help", async (req, res) => {
    const waiterId = waiterOfActor(res);
    if (!waiterId) {
      res.status(403).json({ error: "Réservé aux serveurs" });
      return;
    }
    const restaurantId = restaurantOf(res);
    const now = clock();
    const call = (await prisma.tableCall.findFirst({
      where: { id: String(req.params.id), restaurantId, status: "OPEN", ...(await visible(res)) },
      include: { table: { select: { zoneId: true } } },
    })) as (CallRow & { table: { zoneId: string | null } | null }) | null;
    if (!call) {
      res.status(409).json({ error: "Cet appel a déjà été pris en charge" });
      return;
    }
    const helpers = await helpersOf(prisma, restaurantId, waiterId, call.table?.zoneId ?? null, "ALL");
    await prisma.tableCall.update({ where: { id: call.id }, data: { remindedAt: new Date(now), helpZoneId: helpers.helpZoneId } });
    const ids = helpers.ids.filter((id) => id !== waiterId);
    if (notifier) await Promise.all(ids.map((w) => notifier.push("restaurant-waiter", w, payloadOf(call, `Renfort : Table ${call.tableNumber}`))));
    res.json({ helpers: ids.length });
  });

  router.post("/:id/ack", move("ACK"));
  router.post("/:id/done", move("DONE"));

  // Le gérant ou la manageuse envoie un serveur (le même ou un collègue) à une table qui attend : son téléphone sonne
  // seul, avec « Le gérant vous envoie ». L'appel devient le sien.
  router.post("/:id/send", async (req, res) => {
    if (waiterOfActor(res)) {
      res.status(403).json({ error: "Réservé au gérant et à la manageuse" });
      return;
    }
    const parsed = sendInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const restaurantId = restaurantOf(res);
    const waiter = await prisma.restaurantStaff.findFirst({ where: { id: parsed.data.waiterId, restaurantId, role: "WAITER", active: true }, select: { id: true, name: true } });
    if (!waiter) {
      res.status(404).json({ error: "Serveur introuvable" });
      return;
    }
    const sentBy = actorName(res) || "le gérant";
    const { count } = await prisma.tableCall.updateMany({ where: { id: String(req.params.id), restaurantId, status: "OPEN" }, data: { waiterId: waiter.id, sentBy } });
    if (!count) {
      res.status(409).json({ error: "Cet appel a déjà été pris en charge" });
      return;
    }
    const call = (await prisma.tableCall.findUnique({ where: { id: String(req.params.id) } })) as CallRow;
    await notifier?.push("restaurant-waiter", waiter.id, payloadOf(call, `Envoyé par ${firstName(sentBy)} : Table ${call.tableNumber}`));
    res.json({ waiterName: waiter.name });
  });

  return router;
}

// --- Boucle d'une minute (worker.ts) : relance des appels sans réponse, fermeture des appels oubliés ---

type LateCall = RingCall & {
  restaurantId: string;
  rungAt: Date;
  openSince: Date | null;
  remindedAt: Date | null;
  helpZoneId: string | null;
  table: { zoneId: string | null };
  restaurant: { callHelpMin: number | null; callManagerMin: number | null; callHelpScope: string };
};

// Par étapes, d'après les réglages du restaurant (28 décembre 2026) :
// 1. au bout de callHelpMin (2 min) : les collègues du serveur sonnent (« Kossi ne répond pas »), ceux de sa zone
//    d'abord ; sans serveur attribué, toute l'équipe resonne ; sans collègue, le responsable est prévenu tout de suite ;
// 2. au bout de callManagerMin (4 min) : le gérant et la manageuse (appareils du restaurant) et tous les serveurs.
// Une étape par passage : deux étapes dues en même temps se suivent à une minute.
export async function remindTableCalls(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const t = now.getTime();
  const expired = await prisma.tableCall.updateMany({ where: { status: { in: ACTIVE }, rungAt: { lt: new Date(t - CALL_EXPIRE_MS) } }, data: { status: "EXPIRED" } });
  const late = (await prisma.tableCall.findMany({
    where: { status: "OPEN", escalatedAt: null, rungAt: { gte: new Date(t - CALL_EXPIRE_MS) }, OR: [{ openSince: { lt: new Date(t - 60_000) } }, { openSince: null, rungAt: { lt: new Date(t - 60_000) } }] },
    select: {
      id: true,
      restaurantId: true,
      tableNumber: true,
      kind: true,
      payment: true,
      note: true,
      serviceName: true,
      waiterId: true,
      rungAt: true,
      openSince: true,
      remindedAt: true,
      helpZoneId: true,
      table: { select: { zoneId: true } },
      restaurant: { select: { callHelpMin: true, callManagerMin: true, callHelpScope: true } },
    },
  })) as LateCall[];
  let reminded = 0;
  let escalated = 0;
  for (const c of late) {
    const { callHelpMin, callManagerMin, callHelpScope } = c.restaurant;
    if (callHelpMin == null) continue; // relance coupée par le gérant
    const waited = t - (c.openSince ?? c.rungAt).getTime();
    const late = `Toujours en attente : Table ${c.tableNumber}`;
    if (!c.remindedAt) {
      if (waited < callHelpMin * 60_000) continue;
      if (!c.waiterId) {
        // Sans serveur attribué, toute l'équipe sonnait déjà : elle resonne, plus fort.
        const { count } = await prisma.tableCall.updateMany({ where: { id: c.id, remindedAt: null, status: "OPEN" }, data: { remindedAt: now, escalatedAt: now } });
        if (count) await ringEveryone(prisma, notifier, c.restaurantId, c, late);
        reminded += count;
        continue;
      }
      const helpers = await helpersOf(prisma, c.restaurantId, c.waiterId, c.table.zoneId, callHelpScope);
      const staff = await prisma.restaurantStaff.findUnique({ where: { id: c.waiterId }, select: { name: true } });
      const who = firstName(staff?.name) ?? "Le serveur";
      // Personne d'autre à prévenir : le responsable tout de suite.
      const alone = helpers.ids.length === 0;
      // Marqué d'abord : une seule relance même si deux boucles tournent en même temps.
      const { count } = await prisma.tableCall.updateMany({
        where: { id: c.id, remindedAt: null, status: "OPEN" },
        data: { remindedAt: now, helpZoneId: helpers.helpZoneId, ...(alone ? { escalatedAt: now } : {}) },
      });
      if (!count) continue;
      reminded++;
      const body = `${who} ne répond pas · ${callLabel(c)}`;
      await notifier.push("restaurant-waiter", c.waiterId, payloadOf(c, late));
      if (alone) {
        escalated++;
        await notifier.push("restaurant", c.restaurantId, { ...payloadOf(c, late, body), url: "/restaurant/commandes" });
      } else await Promise.all(helpers.ids.map((w) => notifier.push("restaurant-waiter", w, payloadOf(c, `Renfort : Table ${c.tableNumber}`, body))));
      continue;
    }
    if (callManagerMin == null || waited < callManagerMin * 60_000) continue;
    const { count } = await prisma.tableCall.updateMany({ where: { id: c.id, escalatedAt: null, status: "OPEN" }, data: { escalatedAt: now, helpZoneId: null } });
    if (!count) continue;
    escalated++;
    const minutes = Math.floor(waited / 60_000);
    await ringEveryone(prisma, notifier, c.restaurantId, c, `Table ${c.tableNumber} attend depuis ${minutes} min`, [], `Personne n'a répondu · ${callLabel(c)}`);
  }
  return { expired: expired.count, reminded, escalated };
}

// Commande servie ou annulée : l'appel « plat prêt » de la cuisine se ferme (le serveur n'a plus rien à porter).
export async function closeServeCalls(prisma: PrismaClient, restaurantId: string, code: string, now = new Date()) {
  await prisma.tableCall.updateMany({ where: { restaurantId, kind: SERVE_KIND, note: code, status: { in: ACTIVE } }, data: { status: "DONE", doneAt: now } });
}
