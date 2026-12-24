import type { PrismaClient } from "@prisma/client";
import type { Notifier, PushPayload } from "./notify.js";

// Le restaurant peut-il voir ses commandes ? Un commerce est souvent mis en ligne par l'équipe avant que son gérant ait
// un accès (constat du 24 décembre 2026 : 13 restaurants en ligne sur 18). Une commande chez lui n'ouvre aucune alarme :
// personne ne la voit, et elle s'annule toute seule au bout de 20 min.

const ACCESS = {
  ownerEmail: true,
  ownerPasswordHash: true,
  pinHash: true,
  _count: { select: { staff: { where: { active: true } } } },
} as const;

type Access = { ownerEmail: string | null; ownerPasswordHash: string | null; pinHash: string | null; _count: { staff: number } };

// Au moins une personne peut ouvrir l'espace restaurant : gérant (e-mail et mot de passe, ou numéro et PIN) ou équipe.
export const canSignIn = (r: Access) => Boolean((r.ownerEmail && r.ownerPasswordHash) || r.pinHash || r._count.staff > 0);

// Commerces qui n'ont aucun accès, et ceux dont aucun appareil ne reçoit les notifications (liste de l'admin).
export async function restaurantReach(prisma: PrismaClient) {
  const [rows, subs] = await Promise.all([
    prisma.restaurant.findMany({ where: { deletedAt: null }, select: { id: true, ...ACCESS } }),
    prisma.pushSubscription.findMany({ where: { role: "restaurant" }, select: { subject: true }, distinct: ["subject"] }),
  ]);
  const notified = new Set(subs.map((s) => s.subject));
  return new Map(rows.map((r) => [r.id, { hasAccess: canSignIn(r), notified: notified.has(r.id) }]));
}

// Nouvelle commande annoncée à l'équipe. Restaurant sans accès : alarme tout de suite, avec le numéro à appeler, au lieu
// d'attendre l'alerte « sans réponse » des 3 minutes.
export async function staffNewOrder(prisma: PrismaClient, notifier: Notifier, restaurantId: string, order: { code: string }, payload: PushPayload) {
  const r = await Promise.resolve()
    .then(() => prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { name: true, phone: true, ...ACCESS } }))
    .catch(() => null);
  if (!r?._count || canSignIn(r)) return notifier.staff("ORDERS", payload);
  return notifier.staff("ORDERS", {
    ...payload,
    title: `Restaurant à appeler : ${order.code}`,
    body: `${r.name} n'a pas d'accès à l'appli et ne voit pas cette commande. Appelez le ${r.phone}. ${payload.body}`,
    alarm: true,
  });
}
