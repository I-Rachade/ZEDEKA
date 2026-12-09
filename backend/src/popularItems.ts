import type { PrismaClient } from "@prisma/client";

// Plats les plus commandés d'un restaurant : montrés en tête de sa page dans une rubrique « Les plus commandés ».
// Compte les portions des 60 derniers jours (commandes non annulées). Un plat doit avoir été commandé au moins
// MIN_QUANTITY fois pour compter : un restaurant qui démarre n'affiche pas de rubrique tirée d'une ou deux commandes.

export const POPULAR_DAYS = 60;
export const POPULAR_MAX = 5;
export const MIN_QUANTITY = 3;

export function pickPopular(rows: { menuItemId: string; quantity: number }[], available: Set<string>, max = POPULAR_MAX) {
  return rows
    .filter((r) => r.quantity >= MIN_QUANTITY && available.has(r.menuItemId))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, max)
    .map((r) => r.menuItemId);
}

export async function popularItemIds(prisma: PrismaClient, restaurantId: string, available: Set<string>, now = Date.now()) {
  const since = new Date(now - POPULAR_DAYS * 86_400_000);
  const rows = await prisma.orderItem.groupBy({
    by: ["menuItemId"],
    where: { order: { restaurantId, createdAt: { gte: since }, status: { not: "CANCELLED" } } },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: 20,
  });
  return pickPopular(rows.map((r) => ({ menuItemId: r.menuItemId, quantity: r._sum.quantity ?? 0 })), available);
}
