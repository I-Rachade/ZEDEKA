import type { PrismaClient } from "@prisma/client";

// Suivi d'une livraison (OrderTrack), à part de "Order" qui approche la limite de 100 colonnes de D1 (audit du
// 15 décembre 2026). Une ligne par commande, créée au premier besoin.

export type TrackStamp = "handedOverReceivedAt" | "stockRestoredAt" | "alertedPrepAt" | "alertedNoDriverAt" | "alertedHandoverAt" | "recalledAt";

// Crée la ligne si elle n'existe pas. Deux appels en même temps : le second tombe sur la clé déjà prise, sans gravité.
export async function ensureTrack(prisma: PrismaClient, orderId: string) {
  await prisma.orderTrack.upsert({ where: { orderId }, create: { orderId }, update: {} }).catch(() => {});
}

// Note une heure une seule fois : vrai pour le seul appel qui l'a écrite (écriture conditionnelle, comme
// alertedAdminAt). Sert de verrou pour les actions à ne faire qu'une fois (alerte, stock rendu).
export async function stampOnce(prisma: PrismaClient, orderId: string, field: TrackStamp, now = new Date()): Promise<boolean> {
  await ensureTrack(prisma, orderId);
  const { count } = await prisma.orderTrack.updateMany({ where: { orderId, [field]: null }, data: { [field]: now } });
  return count > 0;
}

// Condition « pas encore noté » pour une requête sur les commandes.
export const notStamped = (field: TrackStamp) => ({ OR: [{ track: { is: null } }, { track: { is: { [field]: null } } }] });
