// Prospects et partenariats des commerciaux.
// - 7 étapes (contrat de la secrétaire, annexe 1) : identifié, contacté, rendez-vous, visite, contrat envoyé, signé,
//   partenaire actif ; plus « perdu ».
// - Comptage (contrat du commercial, art. 4) : un partenariat ne compte qu'une fois, pour le commercial noté sur la
//   fiche, quand il devient actif (exclusif : boutique créée et commandes reçues ; BtoB : premières livraisons) et
//   seulement après un accord signé.
// - Objectifs (art. 5) : partenariats exclusifs par mois, BtoB par semaine (réglages).
// - Relance : une fiche sans action depuis plus de 7 jours est à relancer.

export const LEAD_STATUSES = ["IDENTIFIED", "CONTACTED", "MEETING", "VISITED", "CONTRACT_SENT", "SIGNED", "ACTIVE", "LOST"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_KINDS = ["RESTAURANT", "SHOP", "ONLINE_SELLER", "COMPANY", "OTHER"] as const;
export const PARTNERSHIPS = ["EXCLUSIVE", "BTOB"] as const;
export const FOLLOW_UP_DAYS = 7;
const DAY = 86_400_000;

const rank = (s: string) => LEAD_STATUSES.indexOf(s as LeadStatus);

// Contrôle d'un changement d'étape. Renvoie un message d'erreur, ou null.
export function statusChangeError(next: string, lead: { partnership: string | null; commercial: string | null; signedAt: Date | null }): string | null {
  if (next === "ACTIVE") {
    if (!lead.partnership) return "Indiquez le type de partenariat (exclusif ou BtoB) avant de le passer actif";
    if (!lead.commercial) return "Indiquez le commercial qui a fait signer avant de le passer actif";
    if (!lead.signedAt) return "Le partenariat doit d'abord être signé (accord écrit)";
  }
  return null;
}

// Dates posées au changement d'étape : signature et activation, gardées une fois posées (un partenaire ne compte
// qu'une fois).
export function stampsFor(next: string, lead: { signedAt: Date | null; activeAt: Date | null }, now: Date) {
  const out: { signedAt?: Date; activeAt?: Date } = {};
  if (rank(next) >= rank("SIGNED") && next !== "LOST" && !lead.signedAt) out.signedAt = now;
  if (next === "ACTIVE" && !lead.activeAt) out.activeAt = now;
  return out;
}

export const needsFollowUp = (lead: { status: string; lastActionAt: Date }, now: Date) =>
  lead.status !== "ACTIVE" && lead.status !== "LOST" && now.getTime() - lead.lastActionAt.getTime() > FOLLOW_UP_DAYS * DAY;

// Début du mois et de la semaine (lundi) de Lomé (UTC).
export const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
export function weekStart(d: Date) {
  const day = (d.getUTCDay() + 6) % 7; // lundi = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
}

// Résultats par commercial : exclusifs du mois, BtoB de la semaine, comparés aux objectifs.
export function salesScoreboard(
  leads: { commercial: string | null; partnership: string | null; activeAt: Date | null }[],
  targets: { exclusiveMonth: number; btobWeek: number },
  now: Date,
) {
  const m = monthStart(now);
  const w = weekStart(now);
  const by = new Map<string, { commercial: string; exclusiveMonth: number; btobWeek: number }>();
  for (const l of leads) {
    if (!l.commercial || !l.activeAt) continue;
    const row = by.get(l.commercial) ?? { commercial: l.commercial, exclusiveMonth: 0, btobWeek: 0 };
    if (l.partnership === "EXCLUSIVE" && l.activeAt >= m) row.exclusiveMonth++;
    if (l.partnership === "BTOB" && l.activeAt >= w) row.btobWeek++;
    by.set(l.commercial, row);
  }
  return [...by.values()]
    .map((r) => ({ ...r, exclusiveTarget: targets.exclusiveMonth, btobTarget: targets.btobWeek }))
    .sort((a, b) => a.commercial.localeCompare(b.commercial));
}
