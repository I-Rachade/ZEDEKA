import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { firstError, phone } from "./util.js";
import type { RestaurantActor } from "./restaurantTeam.js";

// Réservations de table, notées par l'équipe du restaurant (gérant, manageuse, caissière) : nom, numéro facultatif,
// nombre de personnes, jour et heure, table facultative. Lomé vit à l'heure UTC : les heures sont gardées telles quelles.
// Une même table ne peut pas être réservée deux fois à moins de 2 heures d'écart.

export const RESERVATION_STATUSES = ["BOOKED", "SEATED", "NO_SHOW", "CANCELLED"] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
export const TABLE_HOLD_MS = 2 * 3_600_000;
const MAX_AHEAD_MS = 90 * 86_400_000;
// Une réservation oubliée peut encore être notée jusqu'à une heure après coup.
const PAST_GRACE_MS = 3_600_000;

// AAAA-MM-JJ vérifié caractère par caractère (comme la caisse, src/pos.ts), sans expression régulière sur la saisie.
const isIsoDay = (d: string) => d.length === 10 && [...d].every((ch, i) => (i === 4 || i === 7 ? ch === "-" : ch >= "0" && ch <= "9"));

export const reservationInput = z.object({
  customerName: z.string().trim().min(2, "Nom : 2 caractères minimum").max(80),
  customerPhone: z.union([phone, z.literal("")]).default(""),
  partySize: z.number().int().min(1, "Au moins 1 personne").max(200),
  at: z.string().datetime({ offset: true, message: "Jour et heure invalides" }),
  tableNumber: z.number().int().min(1).max(999).nullable().optional(),
  note: z.string().trim().max(300).optional(),
});

const statusInput = z.object({ status: z.enum(RESERVATION_STATUSES) });

export class ReservationError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// Début et fin d'une journée (UTC).
export function dayRange(day: string | undefined, now = new Date()) {
  const start = day && isIsoDay(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? new Date(`${day}T00:00:00Z`) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { start, end: new Date(start.getTime() + 86_400_000), key: start.toISOString().slice(0, 10) };
}

export function checkWhen(at: Date, now = new Date()) {
  if (at.getTime() < now.getTime() - PAST_GRACE_MS) throw new ReservationError(400, "Cette heure est déjà passée");
  if (at.getTime() > now.getTime() + MAX_AHEAD_MS) throw new ReservationError(400, "Réservation possible jusqu'à 90 jours à l'avance");
}

const hhmm = (d: Date) => d.toISOString().slice(11, 16);

async function checkTableFree(prisma: PrismaClient, restaurantId: string, tableNumber: number | null | undefined, at: Date, exceptId?: string) {
  if (!tableNumber) return;
  const clash = await prisma.tableReservation.findFirst({
    where: {
      restaurantId,
      tableNumber,
      status: "BOOKED",
      at: { gt: new Date(at.getTime() - TABLE_HOLD_MS), lt: new Date(at.getTime() + TABLE_HOLD_MS) },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { at: true, customerName: true },
  });
  if (clash) throw new ReservationError(409, `Table ${tableNumber} déjà réservée à ${hhmm(clash.at)} (${clash.customerName})`);
}

export function reservationsRouter(prisma: PrismaClient, me: (res: Response) => string, actorOf: (res: Response) => RestaurantActor) {
  const router = Router();
  const fail = (res: Response, e: unknown) => {
    if (e instanceof ReservationError) res.status(e.status).json({ error: e.message });
    else throw e;
  };

  // Réservations d'un jour (aujourd'hui par défaut), dans l'ordre des heures, et nombre de réservations à venir.
  router.get("/", async (req, res) => {
    const { start, end, key } = dayRange(typeof req.query.day === "string" ? req.query.day : undefined);
    const restaurantId = me(res);
    const [list, upcoming] = await Promise.all([
      prisma.tableReservation.findMany({ where: { restaurantId, at: { gte: start, lt: end } }, orderBy: { at: "asc" } }),
      prisma.tableReservation.count({ where: { restaurantId, status: "BOOKED", at: { gte: new Date() } } }),
    ]);
    res.json({ day: key, reservations: list, upcoming });
  });

  router.post("/", async (req, res) => {
    const parsed = reservationInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const input = parsed.data;
    const at = new Date(input.at);
    try {
      checkWhen(at);
      await checkTableFree(prisma, me(res), input.tableNumber, at);
      const created = await prisma.tableReservation.create({
        data: {
          restaurantId: me(res),
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          partySize: input.partySize,
          at,
          tableNumber: input.tableNumber ?? null,
          note: input.note || null,
          createdBy: actorOf(res).name,
        },
      });
      res.status(201).json(created);
    } catch (e) {
      fail(res, e);
    }
  });

  // Client arrivé, pas venu, annulée, ou remise en « réservée ».
  router.post("/:id/status", async (req, res) => {
    const parsed = statusInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const r = await prisma.tableReservation.findFirst({ where: { id: req.params.id, restaurantId: me(res) } });
    if (!r) {
      res.status(404).json({ error: "Réservation introuvable" });
      return;
    }
    try {
      if (parsed.data.status === "BOOKED" && r.status !== "BOOKED") await checkTableFree(prisma, r.restaurantId, r.tableNumber, r.at, r.id);
      const updated = await prisma.tableReservation.update({
        where: { id: r.id },
        data: { status: parsed.data.status, statusBy: actorOf(res).name, statusAt: new Date() },
      });
      res.json(updated);
    } catch (e) {
      fail(res, e);
    }
  });

  return router;
}
