import type { PrismaClient } from "@prisma/client";

// Primes des livreurs (indépendants et salariés), ajoutées à leur part (Order.driverEarning) quand la course est
// livrée. Décisions du directeur, 2026-12-01 : prime pluie et prime série pour tous ; pas de prime rush.
// - pluie : l'équipe déclare « Il pleut » dans la répartition (Settings.raining) ; un livreur peut le signaler, l'équipe
//   confirme. Chaque course livrée pendant ce temps reçoit rainBonus ;
// - série : toutes les streakLength courses livrées d'affilée sans désistement (Driver.deliveryStreak), streakBonus.
//   Se désister d'une course réservée ou se faire retirer une course acceptée remet la série à zéro. Refuser une
//   proposition ne compte pas : le livreur choisit ses courses.

export type BonusSettings = { rainBonus: number; streakBonus: number; streakLength: number; raining: boolean };
export type BonusKind = "RAIN" | "STREAK";

// Course livrée : compte la série et renvoie les primes de la course.
export async function deliveryBonus(prisma: PrismaClient, driverId: string, s: BonusSettings): Promise<{ amount: number; kinds: BonusKind[] }> {
  const kinds: BonusKind[] = [];
  let amount = 0;
  if (s.raining && s.rainBonus > 0) (kinds.push("RAIN"), (amount += s.rainBonus));
  if (!(s.streakLength > 0 && s.streakBonus > 0)) return { amount, kinds };
  const d = await prisma.driver.update({ where: { id: driverId }, data: { deliveryStreak: { increment: 1 } }, select: { deliveryStreak: true } });
  if (d.deliveryStreak < s.streakLength) return { amount, kinds };
  // Écriture conditionnelle : deux livraisons simultanées ne paient pas deux fois la même série.
  const { count } = await prisma.driver.updateMany({ where: { id: driverId, deliveryStreak: d.deliveryStreak }, data: { deliveryStreak: 0 } });
  return count ? { amount: amount + s.streakBonus, kinds: [...kinds, "STREAK"] } : { amount, kinds };
}

// Désistement (course réservée rendue, course acceptée retirée) : la série repart de zéro.
export async function breakStreak(prisma: PrismaClient, driverIds: (string | null | undefined)[]) {
  const ids = [...new Set(driverIds.filter((x): x is string => !!x))];
  if (ids.length) await prisma.driver.updateMany({ where: { id: { in: ids } }, data: { deliveryStreak: 0 } });
}
