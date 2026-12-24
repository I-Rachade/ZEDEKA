import { AUTO_RETENUE_NOTE, dailyRetention, driverRates, lomeDay } from "./driverFee.js";
import type { Order, OrderStatus, Prisma, PrismaClient } from "@prisma/client";
import { cancellationFee, driverEarning } from "./delivery.js";
import { deliveryBonus, staffContractBonus } from "./driverBonus.js";
import { hasDeposit, paidByDriverOnSite, settlesOnDeposit } from "./deposit.js";
import { newDeliveryCode } from "./receipt.js";
import { HttpError } from "./routes/adminWrite.js";
import { restoreOrderStock } from "./stock.js";
import type { Notifier } from "./notify.js";
import { refundCancelledPayments } from "./payments/service.js";
import { releaseClaims } from "./usageClaim.js";
import { getSettings } from "./util.js";

// Cycle de vie d'une commande, partagé par l'admin et l'espace restaurant.

export const STATUSES = ["PENDING", "CONFIRMED", "PREPARING", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"] as const;
export const OPEN: OrderStatus[] = ["PENDING", "CONFIRMED", "PREPARING", "READY", "PICKED_UP"];

const TIMESTAMP: Partial<Record<OrderStatus, keyof Order>> = {
  CONFIRMED: "confirmedAt",
  PREPARING: "preparingAt",
  READY: "readyAt",
  PICKED_UP: "pickedUpAt",
  DELIVERED: "deliveredAt",
  CANCELLED: "cancelledAt",
};

// Ce qu'un restaurant peut faire lui-même : accepter, refuser, préparer, déclarer prête.
const RESTAURANT_MOVES: Partial<Record<OrderStatus, OrderStatus[]>> = {
  PENDING: ["CONFIRMED", "PREPARING", "CANCELLED"],
  CONFIRMED: ["PREPARING", "READY"],
  PREPARING: ["READY"],
};

// Un retrait (« à emporter ») n'a pas de livreur : le restaurant le clôture lui-même en le remettant au client.
export function canRestaurantMove(from: OrderStatus, to: OrderStatus, fulfillment: "DELIVERY" | "PICKUP" = "DELIVERY"): boolean {
  if (fulfillment === "PICKUP" && from === "READY" && to === "DELIVERED") return true;
  return RESTAURANT_MOVES[from]?.includes(to) ?? false;
}

// Étape par étape : tant que le restaurant n'a pas accepté la commande, il ne voit ni le livreur ni le numéro
// du client. Il les découvre une fois la commande acceptée.
export function stepView<T extends { status: string; confirmedAt: Date | null; driver?: unknown; customerPhone: string }>(order: T): T {
  const accepted = order.status !== "PENDING" && (order.status !== "CANCELLED" || !!order.confirmedAt);
  return accepted ? order : { ...order, driver: null, customerPhone: "" };
}

// Commandes dont Zedeka doit le prix des plats au restaurant (relevés, « à vous verser »). Un retrait payé en
// espèces au comptoir en est exclu : le restaurant a encaissé lui-même, Zedeka ne lui doit rien.
export const OWED_TO_RESTAURANT: Prisma.OrderWhereInput = { NOT: { fulfillment: "PICKUP", paymentMethod: "CASH" } };

// Retraits payés en espèces au comptoir : leur commission est due à Zedeka et passe en déduction sur le relevé,
// pour ceux livrés à partir de cette date (décision du 2 novembre 2026 ; les plus anciens ne sont pas refacturés).
export const COUNTER_COMMISSION_FROM = new Date("2026-11-03T00:00:00Z");
const COLLECTED_BY_RESTAURANT: Prisma.OrderWhereInput = { fulfillment: "PICKUP", paymentMethod: "CASH" };

// Commandes d'un relevé, pas déjà réglées sur le dépôt : celles dont Zedeka doit les plats au restaurant, et les
// retraits encaissés au comptoir, dont seule la commission compte (le restaurant la doit à Zedeka).
export const SETTLED_BY_STATEMENT: Prisma.OrderWhereInput = {
  paidFromDeposit: false,
  paidByDriver: false,
  // Part déjà créditée sur le solde du restaurant (PORTEFEUILLE.md §8) : jamais payée une seconde fois par relevé.
  walletSplitAt: null,
  OR: [OWED_TO_RESTAURANT, { ...COLLECTED_BY_RESTAURANT, commission: { gt: 0 }, deliveredAt: { gte: COUNTER_COMMISSION_FROM } }],
};

// Part des plats que Zedeka doit au restaurant pour une commande : rien pour un retrait encaissé au comptoir.
export const owedSubtotal = (o: { subtotal: number; fulfillment: string; paymentMethod: string }) =>
  o.fulfillment === "PICKUP" && o.paymentMethod === "CASH" ? 0 : o.subtotal;

// byRestaurant : refus par le restaurant, jamais facturé au client.
export type StatusOptions = { reason?: string; prepMinutes?: number; extraFee?: number; deliveryFee?: number; byRestaurant?: boolean };

export type StatusPlan = {
  // Données à écrire, sans rien changer ailleurs : à poser par une écriture conditionnelle (statut inchangé).
  update: Prisma.OrderUncheckedUpdateInput;
  // Effets de bord (série du livreur, retenue d'abonnement) et champs qui en dépendent, sans les écrire.
  effects: () => Promise<Prisma.OrderUncheckedUpdateInput>;
  // Effets de bord puis écriture de leurs champs : seulement par celui qui a gagné l'écriture conditionnelle.
  commit: () => Promise<Prisma.OrderUncheckedUpdateInput>;
};

// Données à écrire pour passer une commande à un nouveau statut, effets de bord à part. Audit du 15 décembre 2026 :
// deux clôtures en même temps (client et clôture automatique, par exemple) comptaient deux fois la série du livreur
// et la retenue d'abonnement, car ces écritures partaient avant l'écriture conditionnelle. L'appelant écrit
// d'abord `update` sous condition, puis seul le gagnant appelle `commit()`.
export async function planStatus(prisma: PrismaClient, current: Order, to: OrderStatus, opts: StatusOptions = {}): Promise<StatusPlan> {
  if (current.status === "DELIVERED" || current.status === "CANCELLED") {
    throw new HttpError(409, "Cette commande est déjà clôturée");
  }
  const now = new Date();
  const update: Prisma.OrderUncheckedUpdateInput = { status: to };
  let effects = async (): Promise<Prisma.OrderUncheckedUpdateInput> => ({});
  const ts = TIMESTAMP[to];
  if (ts) (update as Record<string, unknown>)[ts] = now;
  // Une acceptation directe en préparation vaut aussi confirmation.
  if (to === "PREPARING" && !current.confirmedAt) update.confirmedAt = now;
  if (opts.prepMinutes !== undefined) update.prepMinutes = opts.prepMinutes;
  // Code que le client donne au livreur pour clôturer sur place, montré dès que la commande part.
  if (to === "PICKED_UP" && !current.deliveryCode) update.deliveryCode = newDeliveryCode();

  // Montants modifiés dans la même demande (admin) : ce sont eux qui comptent pour les frais et la part du livreur.
  const extraFee = opts.extraFee ?? current.extraFee;
  const deliveryFee = opts.deliveryFee ?? current.deliveryFee;
  if (to === "CANCELLED") {
    if (!opts.reason) throw new HttpError(400, "Indiquez le motif d'annulation");
    update.cancellationReason = opts.reason;
    // Le restaurant qui refuse ou annule : le client n'y est pour rien, aucun frais retenu.
    update.cancellationFee = opts.byRestaurant ? 0 : cancellationFee({ ...current, extraFee, deliveryFee }, await getSettings(prisma), now);
  }
  if (to === "DELIVERED") {
    // Les salariés de Zedeka touchent leur salaire, pas de part par course.
    const driver = current.driverId ? await prisma.driver.findUnique({ where: { id: current.driverId }, select: { employment: true, feeMode: true, zedekaShare: true } }) : null;
    const staffDriver = driver?.employment === "STAFF";
    const settings = await getSettings(prisma);
    // Indépendant : pourcentage propre, ou abonnement (il garde tout) ; sinon la part des Réglages (src/driverFee.ts).
    const base = staffDriver ? 0 : driverEarning({ ...current, extraFee, deliveryFee }, driverRates(driver, settings));
    update.driverEarning = base;
    // Primes (src/driverBonus.ts), comprises dans la part du livreur. Indépendant : pluie et série. Salarié : primes
    // de son contrat de travail (10e livraison, paliers du jour, volume du mois), plus pluie et série si l'équipe
    // l'a choisi (réglage staffRainStreak). Effets de bord : calculés par effects(), après l'écriture gagnante.
    const driverId = current.driverId;
    if (driver && driverId) {
      effects = async () => {
        let amount = 0;
        const kinds: string[] = [];
        const add = (b: { amount: number; kinds: string[] }) => {
          amount += b.amount;
          kinds.push(...b.kinds);
        };
        // La commande peut déjà être notée livrée (écriture gagnante) : elle n'entre pas dans son propre rang.
        if (staffDriver) add(await staffContractBonus(prisma, driverId, deliveryFee + extraFee, settings, now, current.id));
        if (!staffDriver || settings.staffRainStreak) add(await deliveryBonus(prisma, driverId, settings));
        let earning = base + amount;
        // Indépendant en abonnement sans abonnement payé : le prix du jour (600 F) est retenu sur sa première course
        // du jour, puis sur les suivantes si elle ne suffit pas (src/driverFee.ts).
        if (driver.employment === "FREELANCE" && driver.feeMode === "SUBSCRIPTION") {
          earning -= await retainDailySubscription(prisma, driverId, earning, settings.driverSubDayPrice, now);
        }
        return { driverEarning: earning, driverBonus: amount, driverBonusKinds: kinds.join(",") };
      };
    }
    // Mobile money : la commande n'est payée que si le fournisseur l'a confirmé (src/payments/service.ts, applyCollect).
    // Sans confirmation, elle passe en espèces : le livreur les a reçues à la remise (src/driver.ts, cashDue), ou
    // l'écran Finances les lui réclame. Avant l'audit du 14 décembre 2026, elle était marquée payée sans paiement.
    if (current.paymentMethod === "MOBILE_MONEY" && current.paymentStatus !== "PAID") update.paymentMethod = "CASH";
    // Facturée à l'entreprise : le livreur n'a rien encaissé, quelle que soit la personne qui clôture (livreur, client,
    // équipe). Sans ce zéro, une clôture par l'admin faisait réclamer le total au livreur (src/deposit.ts, cashToRemit).
    if (current.companyId && current.cashCollected === null) update.cashCollected = 0;
    // Retrait remis au client : payé au comptoir s'il ne l'était pas déjà.
    if (current.fulfillment === "PICKUP") update.paymentStatus = "PAID";
    // Restaurant avec un dépôt Zedeka : livreur salarié, il se paie les plats sur le dépôt ; livreur indépendant,
    // celui-ci lui a payé les plats sur place. Dans les deux cas, la commande ne passera pas par un relevé.
    if (current.restaurantId) {
      const deposit = await hasDeposit(prisma, current.restaurantId);
      const paymentMethod = (update.paymentMethod as Order["paymentMethod"] | undefined) ?? current.paymentMethod;
      if (settlesOnDeposit({ ...current, paymentMethod }, deposit, staffDriver)) update.paidFromDeposit = true;
      else if (paidByDriverOnSite(current, deposit, driver?.employment === "FREELANCE" ? "FREELANCE" : null)) update.paidByDriver = true;
    }
    update.closedBy = "ADMIN"; // remplacé par CUSTOMER, CODE ou AUTO selon qui clôture
  }
  const commit = async () => {
    const extra = await effects();
    if (Object.keys(extra).length) await prisma.order.update({ where: { id: current.id }, data: extra });
    return extra;
  };
  return { update, effects, commit };
}

// Données à écrire, effets de bord compris (lancés avant l'écriture). Réservé aux étapes sans effets de bord
// (annulation, ramassage, préparation) ou sans livreur ; une clôture avec livreur passe par planStatus et commit().
export async function statusUpdate(prisma: PrismaClient, current: Order, to: OrderStatus, opts: StatusOptions = {}): Promise<Prisma.OrderUncheckedUpdateInput> {
  const plan = await planStatus(prisma, current, to, opts);
  return Object.assign(plan.update, await plan.effects());
}

// Commande annulée : les propositions en attente ou acceptées sont retirées aux livreurs (audit du 15 décembre 2026 ;
// avant, un livreur pouvait encore accepter une course annulée).
export async function withdrawOffers(prisma: PrismaClient, orderId: string, now = new Date()): Promise<number> {
  const { count } = await prisma.driverAssignment.updateMany({ where: { orderId, status: { in: ["SENT", "ACCEPTED"] } }, data: { status: "WITHDRAWN", respondedAt: now } });
  return count;
}

// Suites de toute annulation (client, restaurant, annulation automatique, admin, marchand, partenaire) : propositions
// retirées aux livreurs, stock des plats rendu (une seule fois), paiement mobile money déjà validé noté « à
// rembourser » (revue du 24 décembre 2026 : avant, l'argent du client n'était noté nulle part), code promo et
// livraison offerte rendus. Ne fait jamais échouer l'annulation déjà écrite : un remboursement pas noté ici (coupure)
// est repris par sweepPayments.
export async function afterCancelled(prisma: PrismaClient, orderId: string, now = new Date(), notifier: Notifier | null = null) {
  await withdrawOffers(prisma, orderId, now).catch((e) => console.error("propositions", e));
  await restoreOrderStock(prisma, orderId, now).catch((e) => console.error("stock", e));
  await refundCancelledPayments(prisma, notifier, orderId, now).catch((e) => console.error("remboursement", e));
  await releaseClaims(prisma, orderId).catch((e) => console.error("réservations", e));
}

// Retient sur une course ce qui manque pour payer la journée d'abonnement du livreur, et l'enregistre comme
// abonnement payé par retenue (valable jusqu'à minuit, heure de Lomé). Renvoie le montant retenu.
export async function retainDailySubscription(prisma: PrismaClient, driverId: string, earning: number, dayPrice: number, now = new Date()): Promise<number> {
  const { start, end } = lomeDay(now);
  const subs = await prisma.driverSubscription.findMany({ where: { driverId, endsAt: { gt: now } }, select: { id: true, amount: true, note: true, method: true, startsAt: true } });
  const isToday = (s: { note: string | null; method: string; startsAt: Date }) => s.method === "RETENUE" && s.note === AUTO_RETENUE_NOTE && s.startsAt >= start;
  const auto = subs.find(isToday);
  const paidCovers = subs.some((s) => !isToday(s) && s.startsAt <= now);
  const take = dailyRetention({ dayPrice, paidCovers, alreadyRetained: auto?.amount ?? 0, earning });
  if (take <= 0) return 0;
  if (auto) await prisma.driverSubscription.update({ where: { id: auto.id }, data: { amount: { increment: take } } });
  else
    await prisma.driverSubscription.create({
      data: { driverId, plan: "DAY", count: 1, days: 1, amount: take, method: "RETENUE", note: AUTO_RETENUE_NOTE, startsAt: start, endsAt: end, createdBy: "Zedeka (automatique)" },
    });
  return take;
}
