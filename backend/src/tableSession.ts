import type { PrismaClient } from "@prisma/client";

// Session du client à table (28 décembre 2026) : elle finit quand l'addition est réglée, ou une heure après le scan
// (components/TableLock.tsx côté site). L'addition est réglée quand l'équipe marque « Fait » une demande d'addition
// de la table, ou quand elle encaisse au comptoir une commande de la table et qu'il n'en reste aucune à payer.
// Renvoie l'heure du dernier règlement, ou null.
export async function tableBillPaidAt(prisma: PrismaClient, table: { id: string; restaurantId: string; number: number }, now = Date.now()): Promise<string | null> {
  // Commandes encore à payer : celles des 12 dernières heures (une vieille commande oubliée ne bloque pas la table).
  const [bill, paid, unpaid] = await Promise.all([
    prisma.tableCall.findFirst({ where: { tableId: table.id, kind: "BILL", status: "DONE", doneAt: { not: null } }, orderBy: { doneAt: "desc" }, select: { doneAt: true } }),
    prisma.order.findFirst({
      where: { restaurantId: table.restaurantId, tableNumber: table.number, counterPaidAt: { not: null } },
      orderBy: { counterPaidAt: "desc" },
      select: { counterPaidAt: true },
    }),
    prisma.order.count({ where: { restaurantId: table.restaurantId, tableNumber: table.number, paymentStatus: "UNPAID", status: { not: "CANCELLED" }, createdAt: { gte: new Date(now - 12 * 3_600_000) } } }),
  ]);
  const times = [bill?.doneAt, unpaid === 0 ? paid?.counterPaidAt : null].filter((d): d is Date => !!d).map((d) => d.getTime());
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}
