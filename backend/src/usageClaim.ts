import type { PrismaClient } from "@prisma/client";

// Utilisations réservées AVANT la création de la commande (revue du 24 décembre 2026) : code promo « 1 par client »,
// code à nombre d'utilisations limité, livraison offerte (parrainage, points). Sans réservation, plusieurs commandes
// envoyées en même temps lisaient toutes « pas encore utilisé » et prenaient toutes la remise.
//
// Une utilisation = une place numérotée d'une série (clé « <série>:<n> », unique en base, table UsageClaim). Deux
// commandes simultanées visent la même place : la seconde est refusée par la base. La place est rendue quand la
// commande est annulée (afterCancelled), ou si la commande n'a jamais été créée (erreur, envoi en double).

// Place réservée sans commande depuis plus longtemps : création interrompue (coupure), la place est reprise.
export const CLAIM_STALE_MS = 2 * 60_000;
// Places essayées au plus par réservation (trous laissés par des commandes annulées).
const MAX_TRIES = 5;

type Db = Pick<PrismaClient, "usageClaim" | "order">;

// Réserve une place libre parmi first..last de la série. Renvoie la clé prise, ou null si toutes sont prises par des
// commandes en cours.
export async function claimSlot(prisma: Db, series: string, first: number, last: number, now = new Date()): Promise<string | null> {
  const start = Math.max(1, first);
  for (let n = start; n <= last && n < start + MAX_TRIES; n++) {
    const key = `${series}:${n}`;
    if (await tryClaim(prisma, key, now)) return key;
  }
  return null;
}

async function tryClaim(prisma: Db, key: string, now: Date): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await prisma.usageClaim.create({ data: { key, createdAt: now } });
      return true;
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
    const held = await prisma.usageClaim.findUnique({ where: { key } });
    if (!held) continue;
    if (!(await isFree(prisma, held, now))) return false;
    // Rendue seulement si personne ne l'a reprise entre-temps (même ligne, même commande).
    await prisma.usageClaim.deleteMany({ where: { key, createdAt: held.createdAt, orderId: held.orderId } });
  }
  return false;
}

async function isFree(prisma: Db, held: { orderId: string | null; createdAt: Date }, now: Date) {
  if (!held.orderId) return now.getTime() - held.createdAt.getTime() > CLAIM_STALE_MS;
  const order = await prisma.order.findUnique({ where: { id: held.orderId }, select: { status: true } });
  return !order || order.status === "CANCELLED";
}

// Commande créée : ses places lui sont rattachées (rendues à son annulation).
export async function attachClaims(prisma: Db, keys: string[], orderId: string) {
  if (keys.length) await prisma.usageClaim.updateMany({ where: { key: { in: keys }, orderId: null }, data: { orderId } });
}

// Commande pas créée (erreur, envoi en double) : places rendues tout de suite.
export async function dropClaims(prisma: Db, keys: string[]) {
  if (keys.length) await prisma.usageClaim.deleteMany({ where: { key: { in: keys }, orderId: null } });
}

// Commande annulée : ses places sont rendues.
export async function releaseClaims(prisma: Db, orderId: string) {
  await prisma.usageClaim.deleteMany({ where: { orderId } });
}
