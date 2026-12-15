import type { PrismaClient } from "@prisma/client";

// Primes des livreurs (indépendants et salariés), ajoutées à leur part (Order.driverEarning) quand la course est
// livrée. Décisions du directeur, 2026-12-01 : prime pluie et prime série pour tous ; pas de prime rush.
// - pluie : l'équipe déclare « Il pleut » dans la répartition (Settings.raining) ; un livreur peut le signaler, l'équipe
//   confirme. Chaque course livrée pendant ce temps reçoit rainBonus ;
// - série : toutes les streakLength courses livrées d'affilée sans désistement (Driver.deliveryStreak), streakBonus.
//   Se désister d'une course réservée ou se faire retirer une course acceptée remet la série à zéro. Refuser une
//   proposition ne compte pas : le livreur choisit ses courses.

export type BonusSettings = { rainBonus: number; streakBonus: number; streakLength: number; raining: boolean };
export type BonusKind = "RAIN" | "STREAK" | "DAY_TENTH" | "DAY_TIER1" | "DAY_TIER2" | "MONTH";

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

// --- Primes du contrat de travail des livreurs salariés (« Livreur à temps plein », art. 5.2 et annexe 1) ---
// - 10e livraison du jour : les frais de livraison de la course reviennent au livreur, au moins staffTenthMin ;
// - paliers du jour : prime à la 15e livraison (staffDayTier1), puis à la 20e (staffDayTier2) ;
// - volume du mois : prime à la 300e livraison du mois (staffMonth).
// Seules les livraisons réussies (DELIVERED) comptent : annulées ou échouées, rien. Journée et mois de Lomé (UTC).
export type StaffBonusSettings = {
  staffTenthRank: number;
  staffTenthMin: number;
  staffDayTier1Rank: number;
  staffDayTier1Bonus: number;
  staffDayTier2Rank: number;
  staffDayTier2Bonus: number;
  staffMonthRank: number;
  staffMonthBonus: number;
};

export const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

// Primes dues pour la livraison de rang `dayRank` dans la journée et `monthRank` dans le mois (1 = la première).
export function staffBonusFor(dayRank: number, monthRank: number, fee: number, s: StaffBonusSettings): { amount: number; kinds: BonusKind[] } {
  const kinds: BonusKind[] = [];
  let amount = 0;
  if (s.staffTenthRank > 0 && dayRank === s.staffTenthRank) (kinds.push("DAY_TENTH"), (amount += Math.max(fee, s.staffTenthMin)));
  if (s.staffDayTier1Rank > 0 && s.staffDayTier1Bonus > 0 && dayRank === s.staffDayTier1Rank) (kinds.push("DAY_TIER1"), (amount += s.staffDayTier1Bonus));
  if (s.staffDayTier2Rank > 0 && s.staffDayTier2Bonus > 0 && dayRank === s.staffDayTier2Rank) (kinds.push("DAY_TIER2"), (amount += s.staffDayTier2Bonus));
  if (s.staffMonthRank > 0 && s.staffMonthBonus > 0 && monthRank === s.staffMonthRank) (kinds.push("MONTH"), (amount += s.staffMonthBonus));
  return { amount, kinds };
}

// Livraisons réussies d'un livreur depuis le début de la journée et du mois (la course en cours n'est pas comptée :
// exceptId, quand elle est déjà notée livrée avant le calcul des primes).
export async function deliveredCounts(prisma: PrismaClient, driverId: string, now: Date, exceptId?: string): Promise<{ today: number; month: number }> {
  const except = exceptId ? { id: { not: exceptId } } : {};
  const [today, month] = await Promise.all([
    prisma.order.count({ where: { driverId, status: "DELIVERED", deliveredAt: { gte: dayStart(now) }, ...except } }),
    prisma.order.count({ where: { driverId, status: "DELIVERED", deliveredAt: { gte: monthStart(now) }, ...except } }),
  ]);
  return { today, month };
}

// Course livrée par un salarié : primes du contrat selon son rang dans la journée et dans le mois.
export async function staffContractBonus(prisma: PrismaClient, driverId: string, fee: number, s: StaffBonusSettings, now = new Date(), exceptId?: string) {
  const c = await deliveredCounts(prisma, driverId, now, exceptId);
  return staffBonusFor(c.today + 1, c.month + 1, fee, s);
}
