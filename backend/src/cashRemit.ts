import type { PrismaClient } from "@prisma/client";
import { cashToRemit, COST_SELECT, TO_REMIT } from "./deposit.js";
import type { Notifier } from "./notify.js";
import { formatFcfa } from "./pricing.js";

// Heure limite de remise des espèces (contrats des livreurs : « chaque jour, au plus tard à ___ h »). Réglage
// Settings.cashRemitHour, en heure de Lomé (UTC) ; 0 : pas d'heure, aucun rappel.
// Passé l'heure, un livreur qui garde des espèces de courses livrées avant l'heure limite du jour reçoit un rappel,
// et l'équipe (finances) une alerte, une seule fois par jour et par livreur.

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

// Heure limite du jour `now` (Date UTC), ou null s'il n'y en a pas.
export function remitDeadline(hour: number, now: Date): Date | null {
  if (!(hour >= 1 && hour <= 23)) return null;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour));
}

// Tâche planifiée (une fois par heure).
export async function remindCashRemit(prisma: PrismaClient, notifier: Notifier, now = new Date()): Promise<number> {
  const settings = await prisma.settings.findFirst({ where: { id: 1 }, select: { cashRemitHour: true } });
  const deadline = remitDeadline(settings?.cashRemitHour ?? 0, now);
  if (!deadline || now < deadline) return 0;
  const today = dayKey(now);
  const orders = await prisma.order.findMany({
    where: { ...TO_REMIT, driverId: { not: null }, deliveredAt: { lt: deadline } },
    select: { driverId: true, total: true, cashCollected: true, paymentMethod: true, paidByDriver: true, ...COST_SELECT },
  });
  const owed = new Map<string, number>();
  for (const o of orders) if (o.driverId) owed.set(o.driverId, (owed.get(o.driverId) ?? 0) + cashToRemit(o));
  let sent = 0;
  for (const [driverId, amount] of owed) {
    if (amount <= 0) continue;
    // Écriture conditionnelle : un seul rappel par jour, même si deux tâches tournent en même temps.
    const claimed = await prisma.driver.updateMany({ where: { id: driverId, OR: [{ cashRemindedOn: null }, { cashRemindedOn: { not: today } }] }, data: { cashRemindedOn: today } });
    if (claimed.count === 0) continue;
    sent++;
    const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { name: true } });
    const hour = `${deadline.getUTCHours()} h`;
    await notifier
      .push("driver", driverId, {
        title: "Espèces à remettre",
        body: `${formatFcfa(amount)} à remettre à Zedeka : l'heure limite (${hour}) est passée.`,
        url: "/livreur",
        tag: `cash-${today}`,
      })
      .catch(() => {});
    await notifier
      .staff("FINANCE", {
        title: "Espèces non remises",
        body: `${driver?.name ?? "Livreur"} garde ${formatFcfa(amount)} après ${hour}.`,
        url: "/admin/finances",
        tag: `cash-${driverId}-${today}`,
      })
      .catch(() => {});
  }
  return sent;
}
