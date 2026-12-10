// Ce que Zedeka prend à un livreur indépendant (décision de Rachade, 6 déc. 2026) :
// - COMMISSION : Zedeka prend un pourcentage des frais de livraison. Pourcentage propre au livreur (zedekaShare),
//   sinon la « part du livreur » des Réglages (au départ 100 % : Zedeka ne prend rien) ;
// - SUBSCRIPTION : le livreur paie un abonnement (600 F par jour ou 15 000 F par mois) et garde tous les frais.
//   Sans abonnement payé, le prix du jour est retenu sur ses gains du jour, à la fin de la journée de travail
//   (décision de Rachade, 10 déc. 2026 ; src/driverDayFee.ts). Une journée sans course ne coûte rien.
// Les salariés n'ont pas de part par course (salaire mensuel) : rien ici ne les concerne.

export const FEE_MODES = ["COMMISSION", "SUBSCRIPTION"] as const;
export type FeeMode = (typeof FEE_MODES)[number];
export const SUB_PLANS = { DAY: 1, MONTH: 30 } as const;
export type SubPlan = keyof typeof SUB_PLANS;
const DAY_MS = 86_400_000;

type DriverFee = { feeMode: string; zedekaShare: number | null };
type Rates = { foodDriverCommission: number; parcelDriverCommission: number };

// Parts du livreur (%) à appliquer à ses courses, repas et colis.
export function driverRates(d: DriverFee | null | undefined, settings: Rates): Rates {
  if (!d) return settings;
  if (d.feeMode === "SUBSCRIPTION") return { foodDriverCommission: 100, parcelDriverCommission: 100 };
  if (d.zedekaShare !== null && d.zedekaShare !== undefined) {
    const keep = Math.max(0, Math.min(100, 100 - d.zedekaShare));
    return { foodDriverCommission: keep, parcelDriverCommission: keep };
  }
  return settings;
}

// Nouvelle période d'abonnement : à la suite de celle en cours (ou à partir de maintenant).
export function subscriptionPeriod(plan: SubPlan, count: number, currentEnd: Date | null, now = new Date()) {
  const days = SUB_PLANS[plan] * count;
  const startsAt = currentEnd && currentEnd > now ? currentEnd : now;
  return { days, startsAt, endsAt: new Date(startsAt.getTime() + days * DAY_MS) };
}

// Fin de l'abonnement payé le plus loin, ou null.
export function subscriptionEnd(subs: { endsAt: Date }[]): Date | null {
  return subs.reduce<Date | null>((max, s) => (!max || s.endsAt > max ? s.endsAt : max), null);
}

// Résumé montré au livreur et à l'équipe.
export function feeSummary(d: DriverFee, settings: Rates, subs: { endsAt: Date }[], now = new Date()) {
  const rates = driverRates(d, settings);
  const until = subscriptionEnd(subs);
  return {
    mode: (d.feeMode === "SUBSCRIPTION" ? "SUBSCRIPTION" : "COMMISSION") as FeeMode,
    // Part gardée par le livreur sur les repas et sur les colis (%).
    keepFood: rates.foodDriverCommission,
    keepParcel: rates.parcelDriverCommission,
    zedekaShare: d.zedekaShare,
    subscriptionUntil: until,
    // Abonnement choisi mais pas (ou plus) payé.
    subscriptionLate: d.feeMode === "SUBSCRIPTION" && (!until || until <= now),
  };
}

// Journée en heure de Lomé (UTC+0) : de minuit à minuit.
export function lomeDay(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

// Note des abonnements créés par la retenue automatique (à distinguer de ceux payés au bureau).
export const AUTO_RETENUE_NOTE = "Retenue automatique en fin de journée";

// Retenue de fin de journée d'un livreur en abonnement : rien s'il a un abonnement payé qui couvre la journée,
// sinon ce qui manque encore pour payer la journée, dans la limite de ce qu'il a gagné ce jour-là.
export function dailyRetention(o: { dayPrice: number; paidCovers: boolean; alreadyRetained: number; earning: number }): number {
  if (o.paidCovers) return 0;
  const due = Math.max(0, o.dayPrice - o.alreadyRetained);
  return Math.max(0, Math.min(due, o.earning));
}

// Répartit une retenue sur les courses du jour, de la plus récente à la plus ancienne, sans passer une part sous 0.
export function spreadRetention(orders: { id: string; earning: number }[], take: number): { id: string; minus: number }[] {
  const out: { id: string; minus: number }[] = [];
  let left = take;
  for (const o of orders) {
    if (left <= 0) break;
    const minus = Math.min(left, Math.max(0, o.earning));
    if (minus > 0) out.push({ id: o.id, minus });
    left -= minus;
  }
  return out;
}
