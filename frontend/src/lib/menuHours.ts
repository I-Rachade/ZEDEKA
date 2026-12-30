// Menu du jour et horaires des plats (plan 2027, phase 1, module L) : un maquis sert le fufu le lundi, le riz le midi.
// Lomé vit à l'heure UTC : jours et heures se lisent en UTC. Copie de backend/src/menuHours.ts : la carte grise un plat que l'API refuserait.
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const SERVE_DAYS = /^([0-6](,[0-6])*)?$/;

export type ServeRule = { serveDays: string; serveFrom: string | null; serveUntil: string | null };

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const daysOf = (serveDays: string) => (serveDays ? serveDays.split(",").map(Number) : []);

// Servi à cet instant ? Sans jours ni heures : toujours. Créneau qui passe minuit (ex. 20:00 → 02:00) compris.
export function servedAt(rule: ServeRule, at: Date): boolean {
  const days = daysOf(rule.serveDays);
  if (days.length && !days.includes(at.getUTCDay())) return false;
  if (!rule.serveFrom && !rule.serveUntil) return true;
  const now = at.getUTCHours() * 60 + at.getUTCMinutes();
  const from = rule.serveFrom ? minutes(rule.serveFrom) : 0;
  const until = rule.serveUntil ? minutes(rule.serveUntil) : 24 * 60;
  return from <= until ? now >= from && now < until : now >= from || now < until;
}

const DAY_NAMES = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

// « lun., mer. de 11:30 à 15:00 », pour le message d'erreur.
export function serveLabel(rule: ServeRule): string {
  const days = daysOf(rule.serveDays).map((d) => DAY_NAMES[d]).join(", ");
  const hours = rule.serveFrom || rule.serveUntil ? `de ${rule.serveFrom ?? "00:00"} à ${rule.serveUntil ?? "24:00"}` : "";
  return [days, hours].filter(Boolean).join(" ") || "tous les jours";
}

// Plat servi plus tard ou un autre jour : le libellé court de la carte (« Pas servi maintenant »), sinon null.
export const notServedNow = (rule: Partial<ServeRule>, at = new Date()) =>
  !servedAt({ serveDays: rule.serveDays ?? "", serveFrom: rule.serveFrom ?? null, serveUntil: rule.serveUntil ?? null }, at);
export const hasServeRule = (rule: Partial<ServeRule>) => !!(rule.serveDays || rule.serveFrom || rule.serveUntil);
