import type { StaffNotification } from "@/app/admin/NotificationCenter";

// Alertes du bilan de sécurité déjà réglées. Chaque bilan remplace le précédent : seule la dernière alerte du bilan
// peut rester ouverte, et seulement si le dernier bilan a encore une faille critique ou haute.
// Les alertes réglées restent dans le fil, marquées « Réglée », mais ne comptent plus parmi les alertes critiques.
const AUDIT_TITLE = "Bilan de sécurité";

type Audit = { ranAt: string; counts: { critical: number; high: number } } | null | undefined;

export function settledAuditAlerts(items: Pick<StaffNotification, "id" | "title" | "createdAt">[], audit: Audit): Set<string> {
  const alerts = items.filter((n) => n.title.startsWith(AUDIT_TITLE)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const settled = new Set(alerts.slice(1).map((n) => n.id));
  const latest = alerts[0];
  const clean = audit && audit.counts.critical === 0 && audit.counts.high === 0;
  // Un bilan propre lancé après l'alerte la règle (marge d'une minute : l'alerte part juste après son bilan).
  if (latest && clean && Date.parse(audit.ranAt) > Date.parse(latest.createdAt) - 60_000) settled.add(latest.id);
  return settled;
}
