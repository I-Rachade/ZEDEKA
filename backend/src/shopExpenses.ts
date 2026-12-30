import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { DAY_PATTERN, dayOf } from "./cashClosing.js";
import { restaurantPromoCost } from "./routes/adminFinance.js";

// Dépenses du commerce et reste de la journée (plan 2027, phase 1, module R) : « combien j'ai gagné aujourd'hui ? ».
// Ventes nettes du jour (plats vendus, moins la commission Zedeka et les codes promo payés par le commerce) moins les
// dépenses notées. Lomé vit à l'heure UTC : un jour = un jour UTC. Le coût des ingrédients n'est pas compté à part :
// il est dans les dépenses du marché.
export const EXPENSE_CATEGORIES = ["MARCHE", "GAZ", "SALAIRES", "LOYER", "TRANSPORT", "AUTRE"] as const;

type SaleRow = { subtotal: number; commission: number; discount: number; promoPayer: string | null; fulfillment: string; paymentMethod: string };
type ExpenseRow = { category: string; amount: number };

export function dayResult(sales: SaleRow[], expenses: ExpenseRow[]) {
  const gross = sales.reduce((s, o) => s + o.subtotal, 0);
  const net = sales.reduce((s, o) => s + o.subtotal - o.commission - restaurantPromoCost(o), 0);
  const spent = expenses.reduce((s, e) => s + e.amount, 0);
  const byCategory = EXPENSE_CATEGORIES.map((category) => ({ category, amount: expenses.filter((e) => e.category === category).reduce((s, e) => s + e.amount, 0) })).filter((c) => c.amount > 0);
  return { orders: sales.length, gross, net, spent, left: net - spent, byCategory };
}

const expenseInput = z.object({
  day: z.string().regex(DAY_PATTERN),
  category: z.enum(EXPENSE_CATEGORIES),
  label: z.string().trim().max(80).optional(),
  amount: z.number().int().min(1).max(100_000_000),
});

export function shopExpensesRouter(prisma: PrismaClient, restaurantOf: (res: Response) => string, actorName: (res: Response) => string) {
  const router = Router();

  async function report(restaurantId: string, day: string) {
    const start = new Date(`${day}T00:00:00.000Z`);
    const [sales, expenses] = await Promise.all([
      prisma.order.findMany({
        where: { restaurantId, createdAt: { gte: start, lt: new Date(start.getTime() + 86_400_000) }, status: { not: "CANCELLED" } },
        select: { subtotal: true, commission: true, discount: true, promoPayer: true, fulfillment: true, paymentMethod: true },
      }),
      prisma.shopExpense.findMany({ where: { restaurantId, day }, orderBy: { createdAt: "desc" } }),
    ]);
    return { day, ...dayResult(sales, expenses), expenses };
  }

  const dayParam = (v: unknown) => (typeof v === "string" && DAY_PATTERN.test(v) ? v : dayOf(new Date()));

  router.get("/", async (req, res) => {
    res.json(await report(restaurantOf(res), dayParam(req.query.day)));
  });

  router.post("/", async (req, res) => {
    const parsed = expenseInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Dépense invalide" });
      return;
    }
    if (parsed.data.day > dayOf(new Date())) {
      res.status(400).json({ error: "On ne note pas une dépense à venir" });
      return;
    }
    const restaurantId = restaurantOf(res);
    await prisma.shopExpense.create({ data: { ...parsed.data, label: parsed.data.label || null, restaurantId, createdBy: actorName(res) } });
    res.status(201).json(await report(restaurantId, parsed.data.day));
  });

  router.delete("/:id", async (req, res) => {
    const restaurantId = restaurantOf(res);
    const row = await prisma.shopExpense.findFirst({ where: { id: req.params.id, restaurantId } });
    if (!row) {
      res.status(404).json({ error: "Dépense introuvable" });
      return;
    }
    await prisma.shopExpense.delete({ where: { id: row.id } });
    res.json(await report(restaurantId, row.day));
  });

  return router;
}
