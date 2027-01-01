import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

// Clôture de caisse du soir (plan 2027, phase 1, module K) : le soir, la caissière ou le gérant voit ce que chacun a
// encaissé au comptoir, compte le tiroir et note l'écart. Lomé vit à l'heure UTC : un jour = un jour UTC.
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const bounds = (day: string) => {
  const start = new Date(`${day}T00:00:00.000Z`);
  return { gte: start, lt: new Date(start.getTime() + 86_400_000) };
};

type PaidRow = { counterPaidBy: string | null; total: number; paymentMethod: string; status: string };
export type CashierLine = { name: string; tickets: number; total: number };
export type CashReport = { tickets: number; cashSales: number; byCashier: CashierLine[] };

// Encaissements au comptoir du jour, par personne, sans les commandes annulées après coup.
export function summarizeCash(rows: PaidRow[]): CashReport {
  const kept = rows.filter((r) => r.status !== "CANCELLED" && r.paymentMethod === "CASH");
  const by = new Map<string, CashierLine>();
  for (const r of kept) {
    const name = r.counterPaidBy?.trim() || "Sans nom";
    const line = by.get(name) ?? { name, tickets: 0, total: 0 };
    line.tickets += 1;
    line.total += r.total;
    by.set(name, line);
  }
  const byCashier = [...by.values()].sort((a, b) => b.total - a.total);
  return { tickets: kept.length, cashSales: byCashier.reduce((s, l) => s + l.total, 0), byCashier };
}

export const closingGap = (openingFloat: number, cashSales: number, countedCash: number) => countedCash - (openingFloat + cashSales);

const closeInput = z.object({
  day: z.string().regex(DAY_PATTERN),
  openingFloat: z.number().int().min(0).max(100_000_000),
  countedCash: z.number().int().min(0).max(100_000_000),
  note: z.string().trim().max(300).optional(),
});

export function cashClosingRouter(prisma: PrismaClient, restaurantOf: (res: Response) => string, actorName: (res: Response) => string) {
  const router = Router();

  async function report(restaurantId: string, day: string) {
    const range = bounds(day);
    const [paid, unpaid, closing] = await Promise.all([
      prisma.order.findMany({
        where: { restaurantId, counterPaidAt: range },
        select: { counterPaidBy: true, total: true, paymentMethod: true, status: true },
      }),
      // Commandes du comptoir (sur place, à emporter) servies ou prêtes mais pas encore encaissées.
      prisma.order.findMany({
        where: { restaurantId, fulfillment: "PICKUP", createdAt: range, paymentStatus: "UNPAID", status: { notIn: ["CANCELLED", "PENDING"] } },
        select: { total: true },
      }),
      prisma.cashClosing.findUnique({ where: { restaurantId_day: { restaurantId, day } } }),
    ]);
    return {
      day,
      ...summarizeCash(paid),
      unpaid: { count: unpaid.length, total: unpaid.reduce((s, o) => s + o.total, 0) },
      closing,
    };
  }

  router.get("/", async (req, res) => {
    // nosemgrep: regex_dos -- DAY_PATTERN est fixe (^\d{4}-\d{2}-\d{2}$), linéaire, sans retour arrière possible.
    const day = typeof req.query.day === "string" && DAY_PATTERN.test(req.query.day) ? req.query.day : dayOf(new Date());
    res.json(await report(restaurantOf(res), day));
  });

  // Clôturer (ou refaire la clôture du jour) : le total encaissé est relu et figé à cet instant.
  router.post("/", async (req, res) => {
    const parsed = closeInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Montants invalides" });
      return;
    }
    const { day, openingFloat, countedCash, note } = parsed.data;
    if (day > dayOf(new Date())) {
      res.status(400).json({ error: "On ne clôture pas un jour à venir" });
      return;
    }
    const restaurantId = restaurantOf(res);
    const { cashSales } = await report(restaurantId, day);
    const data = { openingFloat, countedCash, cashSales, gap: closingGap(openingFloat, cashSales, countedCash), note: note || null, closedBy: actorName(res) };
    await prisma.cashClosing.upsert({ where: { restaurantId_day: { restaurantId, day } }, create: { restaurantId, day, ...data }, update: data });
    res.json(await report(restaurantId, day));
  });

  return router;
}
