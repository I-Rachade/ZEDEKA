// Sac de livraison Zedeka des livreurs indépendants (contrat « Livreur partenaire indépendant », article 5).
// - forfait de départ (startFee, 2 000 FCFA) à la remise : couvre les deux premiers mois ;
// - à partir du 3e mois, forfait mensuel (monthlyFee, 1 000 FCFA) à la fin de chaque mois ;
// - non payé 7 jours après la fin du mois : en retard (Zedeka peut reprendre le sac et suspendre les courses) ;
// - sac rendu : plus aucun forfait ne court.
// Les paiements couvrent d'abord le forfait de départ, puis les mois dans l'ordre.

export const BAG_GRACE_DAYS = 7;
const DAY = 86_400_000;

// Date anniversaire : `months` mois après `from` (le 31 devient le dernier jour du mois s'il n'existe pas).
export function addMonths(from: Date, months: number): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(from.getUTCDate(), last));
  return d;
}

type Bag = { issuedAt: Date; startFee: number; monthlyFee: number; returnedAt: Date | null };

// Échéances dues à la date `now` : le forfait de départ à la remise, puis un forfait à la fin du 3e mois, du 4e, etc.
export function bagInstallments(bag: Bag, now: Date): { dueAt: Date; amount: number }[] {
  const end = bag.returnedAt && bag.returnedAt < now ? bag.returnedAt : now;
  const out = [{ dueAt: bag.issuedAt, amount: bag.startFee }];
  if (bag.monthlyFee <= 0) return out;
  for (let k = 3; k < 1200; k++) {
    const dueAt = addMonths(bag.issuedAt, k);
    if (dueAt > end) break;
    out.push({ dueAt, amount: bag.monthlyFee });
  }
  return out;
}

// Compte du sac : dû, payé, reste, et retard (échéance non couverte depuis plus de 7 jours).
export function bagBalance(bag: Bag, payments: { amount: number }[], now = new Date()) {
  const items = bagInstallments(bag, now);
  const due = items.reduce((s, i) => s + i.amount, 0);
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  let left = paid;
  let oldestUnpaid: Date | null = null;
  for (const i of items) {
    if (left >= i.amount) {
      left -= i.amount;
      continue;
    }
    oldestUnpaid = i.dueAt;
    break;
  }
  const late = oldestUnpaid !== null && now.getTime() - oldestUnpaid.getTime() > BAG_GRACE_DAYS * DAY;
  // Prochaine échéance mensuelle (sac encore chez le livreur).
  const next = bag.returnedAt ? null : bagInstallments({ ...bag, returnedAt: null }, addMonths(now, 3)).find((i) => i.dueAt > now) ?? null;
  return { due, paid, owed: Math.max(0, due - paid), late, oldestUnpaid, next };
}
