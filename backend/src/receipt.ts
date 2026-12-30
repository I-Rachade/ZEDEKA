import type { Order, PrismaClient } from "@prisma/client";
import { alertLowDeposit } from "./deposit.js";
import { releaseAfterLastDelivery } from "./fleet.js";
import type { Notifier } from "./notify.js";
import { planStatus } from "./orderFlow.js";
import { HttpError } from "./routes/adminWrite.js";
import { notifyCustomer } from "./customerNotify.js";
import { secureRandom } from "./pricing.js";
import { hashLocationToken, isTokenShape, newLocationToken } from "./locationRequest.js";
import { ensureTrack } from "./orderTrack.js";

// Clôture de la livraison par le client. Le livreur déclare la remise (handedOverAt) : la commande attend
// alors le client, qui confirme la réception et note le livreur (et le restaurant s'il le souhaite).
// Sur place, le client peut aussi donner son code de remise (ex. « NZINGA 42 ») au livreur, qui clôture aussitôt.
// Sans réponse du client, la livraison se clôture d'elle-même ; « Je n'ai rien reçu » prévient l'admin.

export const AUTO_CLOSE_MS = 30 * 60_000;
export const RATING_WINDOW_MS = 7 * 24 * 60 * 60_000; // délai pour noter après la livraison

// Commande sans compte : clé remise une seule fois à l'appareil qui commande, seule son empreinte est gardée.
// Le code de la commande ne suffit pas : le livreur et le restaurant le connaissent, et le numéro du client aussi.
export const RECEIPT_KEY_HEADER = "x-receipt-key";

export function newReceiptKey(): { key: string; hash: string } {
  const key = newLocationToken();
  return { key, hash: hashLocationToken(key) };
}

// Qui peut voir le code de livraison et répondre : le compte de la commande, sinon l'appareil qui a la clé.
// Anciennes commandes sans compte ni clé : comme avant, le code de la commande suffit.
export function receiptAllowed(o: Pick<Order, "customerId" | "receiptKeyHash">, customerId: string | null, key: string | undefined): boolean {
  if (o.customerId) return customerId === o.customerId;
  if (!o.receiptKeyHash) return true;
  return !!key && isTokenShape(key) && hashLocationToken(key) === o.receiptKeyHash;
}

export type ClosedBy = "CUSTOMER" | "CODE" | "AUTO" | "ADMIN" | "DRIVER";

// Code de remise : un nom de l'histoire africaine suivi de 2 chiffres, par ex. « NZINGA 42 ».
// Facile à dire au livreur, et 100 noms × 100 nombres = 10 000 codes possibles, autant que les 4 chiffres d'avant.
export const DELIVERY_NAMES = [
  "SOUNDIATA", "NZINGA", "CHAKA", "BEHANZIN", "GHEZO", "AGADJA", "ASANTEWAA", "SAMORY", "LUMUMBA", "SANKARA",
  "NKRUMAH", "OLYMPIO", "MANDELA", "KENYATTA", "NYERERE", "SENGHOR", "CABRAL", "AMINA", "MAKEDA", "TAHARQA",
  "PIYE", "EZANA", "KANKOU", "ASKIA", "SONNI", "OSEI", "MOSHOESHOE", "LOBENGULA", "MENELIK", "TEWODROS",
  "YENNENGA", "POKOU", "KIMPA", "RAMSES", "AKHENATON", "NEFERTITI", "CLEOPATRE", "HANNIBAL", "MASSINISSA",
  "JUGURTHA", "TAYTU", "NANDI", "CETSHWAYO", "DINGANE", "MZILIKAZI", "KABAREGA", "MUTESA", "NDATE", "SITOE",
  "FUNMILAYO", "KAHENA", "TINHINAN", "ABDELKADER", "MUKHTAR", "FODIO", "ODUDUWA", "OVONRAMWEN", "JAJA",
  "OLOMU", "MKWAWA", "MIRAMBO", "LATDIOR", "ALBOURY", "MONDLANE", "MACHEL", "NETO", "NKOMO", "LUTHULI",
  "BIKO", "SOBUKWE", "MAKEBA", "FELA", "SEMBENE", "ACHEBE", "HAMPATE", "DIOP", "MAATHAI", "SARRAOUNIA",
  "AMANIRENAS", "SHABAKA", "SOGOLON", "SOUMAORO", "TIEBA", "BABEMBA", "AGOKOLI", "EWUARE", "ESIGIE", "IDIA",
  "MOREMI", "EFUNSETAN", "MARIAMA", "ABOUBAKRI", "LALIBELA", "FASILIDES", "BIRAGO", "KOUROUMA", "KASAVUBU",
  "NEHANDA", "KINJIKITILE", "BAMBATHA",
] as const;

// Tirage cryptographique : le code clôture la livraison, il ne doit pas être devinable.
export function newDeliveryCode(random: () => number = secureRandom): string {
  const name = DELIVERY_NAMES[Math.floor(random() * DELIVERY_NAMES.length)];
  const digits = Math.floor(random() * 100);
  return `${name} ${String(digits).padStart(2, "0")}`;
}

// Majuscules, sans accents, espaces ni tirets : « Nzinga-42 » vaut « NZINGA 42 ».
export function normalizeDeliveryCode(code: string): string {
  return code.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// Les anciens codes à 4 chiffres des courses en cours restent valables.
export function codeMatches(expected: string | null, given: string | undefined): boolean {
  return !!expected && !!given && normalizeDeliveryCode(given) === normalizeDeliveryCode(expected);
}

// Codes de remise faux : au bout de DELIVERY_CODE_MAX_FAILS, plus d'essai pour cette commande, le client confirme
// lui-même depuis son suivi et l'équipe est alertée (audit du 15 décembre 2026 : 10 000 codes possibles et aucune
// limite, un livreur pouvait les essayer tous pour clôturer sans le client).
export const DELIVERY_CODE_MAX_FAILS = 5;
export const CODE_LOCKED_MESSAGE = "Trop de codes incorrects : le client doit confirmer la réception depuis son suivi";

export async function tryDeliveryCode(
  prisma: PrismaClient,
  notifier: Notifier,
  order: Pick<Order, "id" | "code" | "deliveryCode">,
  given: string,
  who = "Le livreur",
): Promise<{ ok: boolean; left: number }> {
  await ensureTrack(prisma, order.id);
  // Essai réservé avant la comparaison, comme pour les PIN : des essais en rafale ne dépassent pas la limite.
  const { count } = await prisma.orderTrack.updateMany({ where: { orderId: order.id, deliveryCodeFails: { lt: DELIVERY_CODE_MAX_FAILS } }, data: { deliveryCodeFails: { increment: 1 } } });
  if (!count) return { ok: false, left: 0 };
  if (codeMatches(order.deliveryCode, given)) {
    await prisma.orderTrack.updateMany({ where: { orderId: order.id, deliveryCodeFails: { gt: 0 } }, data: { deliveryCodeFails: { decrement: 1 } } });
    return { ok: true, left: DELIVERY_CODE_MAX_FAILS };
  }
  const fails = (await prisma.orderTrack.findUnique({ where: { orderId: order.id }, select: { deliveryCodeFails: true } }))?.deliveryCodeFails ?? DELIVERY_CODE_MAX_FAILS;
  const left = Math.max(0, DELIVERY_CODE_MAX_FAILS - fails);
  if (!left) {
    await notifier.staff("DRIVERS", {
      title: `Codes de remise faux : ${order.code}`,
      body: `${who} a donné ${DELIVERY_CODE_MAX_FAILS} codes faux. Clôture par code bloquée : le client doit confirmer.`,
      url: `/admin/commandes/${order.id}`,
      tag: `code-${order.id}`,
      alarm: true,
    });
  }
  return { ok: false, left };
}

type Receipt = Pick<Order, "status" | "handedOverAt" | "receiptDisputedAt" | "deliveredAt" | "driverId" | "ratedAt" | "fulfillment"> &
  Partial<Pick<Order, "type" | "restaurantId">>;

// Ce qu'on peut noter : le livreur s'il y en a un, sinon le restaurant (repas à table, à emporter ou servi sur
// place). Plan 2027 : ces commandes sans livreur ne pouvaient pas recevoir d'avis.
export const canRate = (o: Receipt) => !!o.driverId || (o.type === "FOOD" && !!o.restaurantId);

// Ce que le client peut faire depuis son suivi.
export function receiptState(o: Receipt, now = new Date()): "CONFIRM" | "DISPUTED" | "RATE" | null {
  if (o.status === "PICKED_UP" && o.handedOverAt) return o.receiptDisputedAt ? "DISPUTED" : "CONFIRM";
  if (o.status === "DELIVERED" && canRate(o) && !o.ratedAt && o.deliveredAt && now.getTime() - o.deliveredAt.getTime() < RATING_WINDOW_MS) return "RATE";
  return null;
}

// Remises déclarées sans réponse du client après AUTO_CLOSE_MS, et non contestées. Le délai compte depuis l'heure
// du serveur à la réception de la remise (receivedAt), pas depuis l'heure de l'appareil, qui peut être antidatée
// (audit du 15 décembre 2026). Anciennes remises sans heure du serveur : handedOverAt.
export function dueForAutoClose(o: Pick<Order, "status" | "handedOverAt" | "receiptDisputedAt"> & { receivedAt?: Date | null }, now = new Date()): boolean {
  const from = o.receivedAt ?? o.handedOverAt;
  return o.status === "PICKED_UP" && !!o.handedOverAt && !!from && !o.receiptDisputedAt && now.getTime() - from.getTime() >= AUTO_CLOSE_MS;
}

// Passe la commande à « livrée » : part du livreur, paiement, heure de remise déclarée par le livreur.
// L'écriture conditionnelle passe d'abord ; primes, série et retenue d'abonnement ne sont comptées que par celui
// qui l'a gagnée (audit du 15 décembre 2026 : deux clôtures simultanées les comptaient deux fois).
export async function closeDelivery(prisma: PrismaClient, notifier: Notifier, current: Order, by: ClosedBy, now = new Date()) {
  const plan = await planStatus(prisma, current, "DELIVERED");
  const update = plan.update;
  update.deliveredAt = current.handedOverAt ?? now;
  update.closedBy = by;
  if (!current.pickedUpAt) update.pickedUpAt = update.deliveredAt;
  // Course déjà clôturée entre-temps (autre appareil, boucle automatique) : rien à faire.
  const { count } = await prisma.order.updateMany({ where: { id: current.id, status: "PICKED_UP" }, data: update as never });
  if (!count) return false;
  await plan.commit();
  if (update.paidFromDeposit && current.restaurantId) void alertLowDeposit(prisma, notifier, current.restaurantId);
  // Salarié passé hors ligne pendant la course : sa moto du parc est rendue maintenant qu'elle est finie.
  if (current.driverId) await releaseAfterLastDelivery(prisma, current.driverId, now).catch(() => false);
  // Le client qui confirme lui-même la réception n'a pas besoin d'être prévenu.
  if (by !== "CUSTOMER") notifyCustomer(notifier, current, "DELIVERED");
  if (current.driverId && by !== "CODE") {
    await notifier.push("driver", current.driverId, {
      title: `Livraison clôturée : ${current.code}`,
      body: by === "CUSTOMER" ? "Le client a confirmé la réception." : "Clôturée sans réponse du client.",
      url: "/livreur",
      tag: `closed-${current.id}`,
    });
  }
  return true;
}

export async function autoCloseDeliveries(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const cutoff = new Date(now.getTime() - AUTO_CLOSE_MS);
  const late = await prisma.order.findMany({
    where: {
      status: "PICKED_UP",
      handedOverAt: { not: null },
      receiptDisputedAt: null,
      // Heure du serveur à la réception de la remise ; anciennes remises sans elle : heure déclarée.
      OR: [{ track: { is: { handedOverReceivedAt: { lte: cutoff } } } }, { handedOverAt: { lte: cutoff }, OR: [{ track: { is: null } }, { track: { is: { handedOverReceivedAt: null } } }] }],
    },
    include: { track: { select: { handedOverReceivedAt: true } } },
    take: 50,
  });
  let closed = 0;
  for (const { track, ...o } of late) {
    if (dueForAutoClose({ ...o, receivedAt: track?.handedOverReceivedAt }, now) && (await closeDelivery(prisma, notifier, o, "AUTO", now))) closed++;
  }
  return closed;
}

export type ReceiptInput =
  | { received: true; driverRating?: number; restaurantRating?: number; comment?: string }
  | { received: false; note: string };

// Réponse du client depuis son suivi : confirmation et notes, notes seules après une clôture par code
// ou automatique, ou contestation.
export async function answerReceipt(prisma: PrismaClient, notifier: Notifier, current: Order, input: ReceiptInput, now = new Date()) {
  const state = receiptState(current, now);
  if (!input.received) {
    if (state !== "CONFIRM") throw new HttpError(409, state === "DISPUTED" ? "Votre signalement est déjà transmis" : "Le livreur n'a pas encore indiqué la remise");
    await prisma.order.update({ where: { id: current.id }, data: { receiptDisputedAt: now, receiptDisputeNote: input.note } });
    await notifier.staff("ORDERS", {
      title: `Commande non reçue : ${current.code}`,
      body: `Le client dit ne rien avoir reçu : ${input.note}`,
      url: `/admin/commandes/${current.id}`,
      tag: `dispute-${current.id}`,
      alarm: true,
    });
    return;
  }
  if (state !== "CONFIRM" && state !== "RATE") throw new HttpError(409, state === "DISPUTED" ? "Votre signalement est en cours de traitement par Zedeka" : "Rien à confirmer pour cette commande");
  // Avec un livreur, sa note est obligatoire ; sans livreur, c'est celle du restaurant.
  if (current.driverId && !input.driverRating) throw new HttpError(400, "Choisissez une note pour le livreur");
  if (!current.driverId && !input.restaurantRating) throw new HttpError(400, "Choisissez une note pour le restaurant");
  const rating = {
    driverRating: current.driverId ? (input.driverRating ?? null) : null,
    restaurantRating: current.type === "FOOD" && current.restaurantId ? (input.restaurantRating ?? null) : null,
    ratingComment: input.comment?.trim() || null,
    ratedAt: now,
  };
  if (state === "CONFIRM") await closeDelivery(prisma, notifier, current, "CUSTOMER", now);
  await prisma.order.update({ where: { id: current.id }, data: rating });
}
