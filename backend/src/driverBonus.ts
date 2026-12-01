import type { PrismaClient } from "@prisma/client";

// Primes des livreurs indépendants, ajoutées à leur part (Order.driverEarning) quand la course est livrée :
// - pluie : l'équipe déclare « Il pleut » dans la répartition (Settings.raining) ; chaque course livrée pendant ce
//   temps reçoit rainBonus ;
// - rush : course livrée pendant une plage de Settings.rushHours (heure de Lomé, UTC+0) ; vide : pas de prime rush ;
// - série : toutes les streakLength courses livrées d'affilée sans désistement (Driver.deliveryStreak), streakBonus.
//   Se désister d'une course réservée ou se faire retirer une course acceptée remet la série à zéro. Refuser une
//   proposition ne compte pas : le livreur choisit ses courses.
// Les salariés touchent leur salaire : pas de prime par course.

export type BonusSettings = { rainBonus: number; rushBonus: number; streakBonus: number; streakLength: number; raining: boolean; rushHours: string };
export type BonusKind = "RAIN" | "RUSH" | "STREAK";

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

// « 11:30-13:30, 18:00-20:30 » : plages en minutes depuis minuit. null si le texte est mal écrit.
export function parseRushHours(text: string): [number, number][] | null {
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  const out: [number, number][] = [];
  for (const p of parts) {
    const [a, b] = p.split("-").map((x) => x.trim());
    if (!a || !b || !HHMM.test(a) || !HHMM.test(b) || minutes(a) >= minutes(b)) return null;
    out.push([minutes(a), minutes(b)]);
  }
  return out;
}

// L'heure de Lomé est l'heure UTC.
export function inRush(rushHours: string, at: Date): boolean {
  const ranges = parseRushHours(rushHours) ?? [];
  const m = at.getUTCHours() * 60 + at.getUTCMinutes();
  return ranges.some(([a, b]) => m >= a && m < b);
}

// Primes d'une course livrée, hors série (la série dépend du compteur du livreur, voir deliveryBonus).
export function instantBonus(s: BonusSettings, at: Date): { amount: number; kinds: BonusKind[] } {
  const kinds: BonusKind[] = [];
  let amount = 0;
  if (s.raining && s.rainBonus > 0) (kinds.push("RAIN"), (amount += s.rainBonus));
  if (s.rushBonus > 0 && inRush(s.rushHours, at)) (kinds.push("RUSH"), (amount += s.rushBonus));
  return { amount, kinds };
}

// Course livrée par un indépendant : compte la série et renvoie toutes les primes de la course.
export async function deliveryBonus(prisma: PrismaClient, driverId: string, s: BonusSettings, at: Date): Promise<{ amount: number; kinds: BonusKind[] }> {
  const { amount, kinds } = instantBonus(s, at);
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
