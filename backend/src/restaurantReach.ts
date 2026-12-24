import type { PrismaClient } from "@prisma/client";
import type { Notifier, PushPayload } from "./notify.js";

// Le commerce voit-il ses commandes ? Avoir un accès ne suffit pas : il faut qu'un écran soit ouvert ou qu'un appareil
// reçoive les notifications. Constat en ligne du 24 décembre 2026 : 13 restaurants actifs sur 18 et 10 boutiques sur 11
// n'ont aucun accès ; et les 3 seules commandes annulées l'ont été chez des restaurants QUI AVAIENT un accès, mais dont
// personne ne regardait l'écran. Une commande chez eux s'annule seule au bout de 20 min.

// Écran vu (pouls de l'espace commerce, src/routes/restaurantPanel.ts) depuis moins de 10 min : joignable.
export const SCREEN_FRESH_MS = 10 * 60_000;
// Abonnement aux notifications créé depuis moins de 30 jours : l'appareil est sans doute toujours là (les abonnements
// morts sont effacés au premier envoi refusé, src/notify.ts).
export const PUSH_FRESH_MS = 30 * 24 * 3_600_000;
// Heure du dernier pouls écrite au plus une fois par minute et par commerce.
export const SEEN_EVERY_MS = 60_000;

// Champs à lire avec le commerce pour juger de son accès et de son écran.
export const REACH_SELECT = {
  ownerEmail: true,
  ownerPasswordHash: true,
  pinHash: true,
  lastSeenAt: true,
  staff: { where: { active: true }, select: { lastLoginAt: true } },
} as const;

export type ReachRow = { ownerEmail: string | null; ownerPasswordHash: string | null; pinHash: string | null; lastSeenAt: Date | null; staff: { lastLoginAt: Date | null }[] };
export type Reach = { hasAccess: boolean; notified: boolean; reachable: boolean; lastSeenAt: Date | null };

// Au moins une personne peut ouvrir l'espace commerce : gérant (e-mail et mot de passe, ou numéro et PIN) ou équipe.
export const canSignIn = (r: Pick<ReachRow, "ownerEmail" | "ownerPasswordHash" | "pinHash"> & { staff: unknown[] }) =>
  Boolean((r.ownerEmail && r.ownerPasswordHash) || r.pinHash || r.staff.length > 0);

// Dernier signe de vie : pouls d'un écran, ou connexion d'un membre de l'équipe.
const lastSign = (r: Pick<ReachRow, "lastSeenAt" | "staff">) =>
  [r.lastSeenAt, ...r.staff.map((s) => s.lastLoginAt)].reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null);

// pushAt : création du plus récent abonnement aux notifications du commerce (null : aucun).
export function reachOf(r: ReachRow, pushAt: Date | null, now = new Date()): Reach {
  const hasAccess = canSignIn(r);
  const seen = lastSign(r);
  const screen = !!seen && now.getTime() - seen.getTime() < SCREEN_FRESH_MS;
  const push = !!pushAt && now.getTime() - pushAt.getTime() < PUSH_FRESH_MS;
  return { hasAccess, notified: !!pushAt, reachable: hasAccess && (screen || push), lastSeenAt: seen };
}

// Création du plus récent abonnement aux notifications, par commerce (une seule lecture groupée).
export async function pushByRestaurant(prisma: PrismaClient, ids?: string[]) {
  const rows = await prisma.pushSubscription.groupBy({
    by: ["subject"],
    where: { role: "restaurant", ...(ids ? { subject: { in: ids } } : {}) },
    _max: { createdAt: true },
  });
  return new Map(rows.map((r) => [r.subject, r._max.createdAt]));
}

// Pouls d'un écran : heure notée au plus une fois par minute (mémoire de l'instance, puis écriture conditionnelle en
// base), pour ne pas écrire à chaque pouls de 5 s.
const lastWrite = new Map<string, number>();
export async function markSeen(prisma: PrismaClient, restaurantId: string, now = new Date()) {
  const last = lastWrite.get(restaurantId);
  if (last !== undefined && now.getTime() - last < SEEN_EVERY_MS) return;
  lastWrite.set(restaurantId, now.getTime());
  const before = new Date(now.getTime() - SEEN_EVERY_MS);
  await prisma.restaurant.updateMany({ where: { id: restaurantId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: before } }] }, data: { lastSeenAt: now } });
}

function since(seen: Date, now: Date) {
  const minutes = Math.max(1, Math.round((now.getTime() - seen.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} jours`;
}

// Pourquoi le commerce ne verra pas la commande (texte de l'alarme), ou null s'il est joignable.
export function unreachableReason(name: string, reach: Reach, now = new Date()): string | null {
  if (reach.reachable) return null;
  if (!reach.hasAccess) return `${name} n'a pas d'accès à l'appli et ne voit pas cette commande.`;
  if (reach.lastSeenAt) return `Écran de ${name} fermé depuis ${since(reach.lastSeenAt, now)}, sans notifications.`;
  return `${name} n'a jamais ouvert son espace commerce et n'a pas de notifications.`;
}

// Nouvelle commande annoncée à l'équipe. Commerce non joignable (sans accès, ou écran fermé sans notifications) :
// alarme tout de suite, avec le numéro à appeler, au lieu d'attendre l'alerte « sans réponse » des 3 minutes. La
// commande est alors notée comme signalée (alertedAdminAt) : la relance des 3 min ne sonne pas une 2e fois. Un
// commerce qui a un accès reçoit en même temps le SMS « ouvrez votre espace » (une seule fois, comme avant) ; un
// commerce sans accès n'en reçoit pas : il n'a pas d'espace à ouvrir, l'équipe l'appelle.
export async function staffNewOrder(prisma: PrismaClient, notifier: Notifier, restaurantId: string, order: { id: string; code: string }, payload: PushPayload, now = new Date()) {
  const found = await Promise.resolve()
    .then(() =>
      Promise.all([
        prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { name: true, phone: true, ...REACH_SELECT } }),
        pushByRestaurant(prisma, [restaurantId]),
      ]),
    )
    .catch(() => null);
  const r = found?.[0];
  const reach = r ? reachOf(r, found[1].get(restaurantId) ?? null, now) : null;
  const why = r && reach ? unreachableReason(r.name, reach, now) : null;
  if (!r || !reach || !why) return notifier.staff("ORDERS", payload);
  const { count } = await prisma.order.updateMany({ where: { id: order.id, alertedAdminAt: null }, data: { alertedAdminAt: now } }).catch(() => ({ count: 0 }));
  if (count && reach.hasAccess) void notifier.sms(r.phone, openSpaceSms(order.code, false)).catch(() => {});
  return notifier.staff("ORDERS", { ...payload, title: `Commerce à appeler : ${order.code}`, body: `${why} Appelez le ${r.phone}. ${payload.body}`, alarm: true });
}

// SMS au commerce qui a un accès : nouvelle commande (écran fermé), ou commande sans réponse depuis 3 min.
export const openSpaceSms = (code: string, late: boolean) =>
  late
    ? `Zedeka : la commande ${code} attend votre réponse depuis 3 minutes. Ouvrez votre espace commerce.`
    : `Zedeka : nouvelle commande ${code}. Ouvrez votre espace commerce pour l'accepter.`;
