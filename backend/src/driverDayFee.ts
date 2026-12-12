import type { PrismaClient } from "@prisma/client";
import { AUTO_RETENUE_NOTE, dailyRetention, lomeDay, spreadRetention } from "./driverFee.js";
import { getSettings } from "./util.js";

// Fin de journée (heure de Lomé) : pour chaque livreur indépendant en abonnement qui a livré aujourd'hui sans
// abonnement payé, le prix du jour (Réglages, 600 F) est retenu sur ses gains du jour (décision de Rachade,
// 10 déc. 2026). La retenue baisse la part du livreur sur ses dernières courses du jour et s'enregistre comme
// abonnement du jour (méthode RETENUE). Sans danger si elle tourne deux fois : seul ce qui manque est retenu.
export async function retainDayFees(prisma: PrismaClient, now = new Date()): Promise<number> {
  const { start, end } = lomeDay(now);
  const settings = await getSettings(prisma);
  const drivers = await prisma.driver.findMany({
    where: { employment: "FREELANCE", feeMode: "SUBSCRIPTION", orders: { some: { status: "DELIVERED", deliveredAt: { gte: start, lt: end } } } },
    select: { id: true },
  });
  let total = 0;
  for (const { id } of drivers) total += await retainDayFee(prisma, id, settings.driverSubDayPrice, now);
  return total;
}

export async function retainDayFee(prisma: PrismaClient, driverId: string, dayPrice: number, now = new Date()): Promise<number> {
  const { start, end } = lomeDay(now);
  const [subs, orders] = await Promise.all([
    prisma.driverSubscription.findMany({ where: { driverId, endsAt: { gt: start }, startsAt: { lt: end } }, select: { id: true, amount: true, note: true, method: true, startsAt: true, endsAt: true } }),
    prisma.order.findMany({
      where: { driverId, status: "DELIVERED", deliveredAt: { gte: start, lt: end } },
      orderBy: { deliveredAt: "desc" },
      select: { id: true, driverEarning: true },
    }),
  ]);
  const isAuto = (s: { note: string | null; method: string }) => s.method === "RETENUE" && s.note === AUTO_RETENUE_NOTE;
  const auto = subs.find(isAuto);
  // Abonnement payé (au bureau) en cours pendant la journée : rien à retenir.
  const paidCovers = subs.some((s) => !isAuto(s));
  const earned = orders.reduce((sum, o) => sum + o.driverEarning, 0);
  const take = dailyRetention({ dayPrice, paidCovers, alreadyRetained: auto?.amount ?? 0, earning: earned });
  if (take <= 0) return 0;
  const parts = spreadRetention(orders.map((o) => ({ id: o.id, earning: o.driverEarning })), take);
  const kept = parts.reduce((sum, p) => sum + p.minus, 0);
  await prisma.$transaction([
    ...parts.map((p) => prisma.order.update({ where: { id: p.id }, data: { driverEarning: { decrement: p.minus } } })),
    auto
      ? prisma.driverSubscription.update({ where: { id: auto.id }, data: { amount: { increment: kept } } })
      : prisma.driverSubscription.create({
          data: { driverId, plan: "DAY", count: 1, days: 1, amount: kept, method: "RETENUE", note: AUTO_RETENUE_NOTE, startsAt: start, endsAt: end, createdBy: "Zedeka (automatique)" },
        }),
  ]);
  return kept;
}
