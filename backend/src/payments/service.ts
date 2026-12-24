import type { PrismaClient } from "@prisma/client";
import type { Notifier } from "../notify.js";
import { WALLET_PROVIDER } from "../wallet.js";
import { formatFcfa } from "../pricing.js";
import { type CollectStatus, type Network, NETWORK_LABEL, type PaymentProvider, ProviderError, type TransferStatus } from "./provider.js";

// Règles du paiement mobile money (src/payments/provider.ts pour le fournisseur).
// - Le client paie le total de sa commande sur le compte marchand de Zedeka ; la commande passe « payée » quand le
//   fournisseur confirme (notification signée, ou vérification à la demande).
// - Sans paiement confirmé dans PAYMENT_WINDOW_MS, la commande repasse en espèces à la livraison : le livreur
//   encaisse, Zedeka ne perd rien et le client est prévenu.
// - Versements : relevé d'un restaurant (montant du relevé, au numéro de reversement du commerce) ou somme due à un
//   livreur indépendant (montant saisi par la direction). Le relevé n'est réglé qu'une fois le versement envoyé.

export const PAYMENT_WINDOW_MS = 15 * 60_000;
// Une nouvelle demande n'est permise qu'après ce délai (le client n'a pas reçu ou a refusé la première).
export const RETRY_AFTER_MS = 60_000;

export class PaymentRuleError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type PayableOrder = {
  id: string;
  code: string;
  total: number;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  customerName: string;
};

export async function startPayment(
  prisma: PrismaClient,
  provider: PaymentProvider,
  order: PayableOrder,
  input: { phone: string; network: Network },
  now = new Date(),
) {
  if (order.status === "CANCELLED") throw new PaymentRuleError(409, "Commande annulée : rien à payer");
  if (order.paymentStatus === "PAID") throw new PaymentRuleError(409, "Commande déjà payée");
  if (order.paymentMethod !== "MOBILE_MONEY") throw new PaymentRuleError(409, "Cette commande se paie en espèces à la livraison");
  if (order.total <= 0) throw new PaymentRuleError(409, "Rien à payer pour cette commande");
  const last = await prisma.mobilePayment.findFirst({ where: { orderId: order.id }, orderBy: { createdAt: "desc" } });
  if (last?.status === "APPROVED") throw new PaymentRuleError(409, "Commande déjà payée");
  if (last?.status === "PENDING" && now.getTime() - last.createdAt.getTime() < RETRY_AFTER_MS) {
    throw new PaymentRuleError(429, PENDING_MESSAGE);
  }
  if (last?.status === "PENDING") await expirePayment(prisma, provider, last, "Remplacée par une nouvelle demande");

  // Une seule demande en attente par commande (index unique partiel, migration 0130) : deux appuis ou deux écrans en
  // même temps, la seconde demande est refusée au lieu de partir sur le téléphone du client.
  let payment;
  try {
    payment = await prisma.mobilePayment.create({
      data: { orderId: order.id, provider: provider.name, network: input.network, phone: input.phone, amount: order.total },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new PaymentRuleError(429, PENDING_MESSAGE);
    throw e;
  }
  try {
    const r = await provider.collect({
      reference: payment.id,
      amount: order.total,
      phone: input.phone,
      network: input.network,
      description: `Zedeka ${order.code}`,
      customerName: order.customerName,
    });
    return prisma.mobilePayment.update({ where: { id: payment.id }, data: { providerRef: r.providerRef, status: r.status } });
  } catch (e) {
    const message = e instanceof ProviderError ? e.message : "Service de paiement injoignable";
    await prisma.mobilePayment.update({ where: { id: payment.id }, data: { status: "DECLINED", failure: message.slice(0, 200) } });
    throw new PaymentRuleError(502, `Paiement impossible pour le moment (${NETWORK_LABEL[input.network]}). Réessayez, ou payez en espèces à la livraison.`);
  }
}

const PENDING_MESSAGE = "Une demande est déjà envoyée sur votre téléphone : validez-la ou réessayez dans une minute";

// Demande laissée sans réponse (remplacée, ou délai passé) : expirée chez nous. L'annulation chez le fournisseur est
// tentée s'il la propose (FedaPay ne la propose pas dans notre intégration : la demande y meurt seule). Si le client
// la valide quand même plus tard, applyCollect la reçoit et note le remboursement (payée deux fois, ou annulée).
async function expirePayment(prisma: PrismaClient, provider: PaymentProvider, p: { id: string; providerRef: string | null }, failure: string) {
  const { count } = await prisma.mobilePayment.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "EXPIRED", failure } });
  if (count && p.providerRef && provider.cancelCollect) await provider.cancelCollect(p.providerRef).catch((e) => console.error("annulation de la demande", e));
}

// Résultat d'un paiement (notification ou vérification). Une commande n'est payée que si le montant confirmé couvre
// son total au moment de la confirmation.
export async function applyCollect(prisma: PrismaClient, notifier: Notifier | null, paymentId: string, status: CollectStatus, now = new Date()) {
  const payment = await prisma.mobilePayment.findUnique({ where: { id: paymentId }, include: { order: { select: { id: true, code: true, total: true } } } });
  if (!payment || payment.status === status || payment.status === "APPROVED") return payment;
  if (status === "PENDING") return payment;
  if (status === "DECLINED") {
    await prisma.mobilePayment.updateMany({ where: { id: payment.id, status: { not: "APPROVED" } }, data: { status: "DECLINED", failure: payment.failure ?? "Refusé ou annulé sur le téléphone" } });
    return prisma.mobilePayment.findUnique({ where: { id: payment.id } });
  }
  // Passage à « payé » atomique (revue du 24 décembre 2026) : la notification du fournisseur et la vérification de la
  // minute peuvent arriver ensemble ; une seule fait la suite (commande payée, remboursement noté).
  const { count } = await prisma.mobilePayment.updateMany({ where: { id: payment.id, status: { not: "APPROVED" } }, data: { status: "APPROVED", approvedAt: now } });
  const updated = await prisma.mobilePayment.findUnique({ where: { id: payment.id } });
  if (count !== 1) return updated;
  const order = payment.order;
  if (payment.amount < order.total) {
    void notifier?.staff("FINANCE", { title: `Paiement incomplet : ${order.code}`, body: `${formatFcfa(payment.amount)} reçus pour ${formatFcfa(order.total)}`, url: `/admin/commandes/${order.id}`, tag: `pay-${order.id}` });
    return updated;
  }
  // Payée même si elle était repassée en espèces entre-temps, tant que le livreur n'a rien encaissé. Déjà réglée
  // (autre demande validée, solde, comptoir, espèces remises au livreur) : le client a payé deux fois.
  const { count: paid } = await prisma.order.updateMany({
    where: { id: order.id, paymentStatus: "UNPAID", OR: [{ cashCollected: null }, { cashCollected: 0 }] },
    data: { paymentStatus: "PAID", paymentMethod: "MOBILE_MONEY" },
  });
  if (!paid) {
    await noteRefundForPayment(prisma, notifier, { ...payment, order }, "Payée deux fois", now);
    return updated;
  }
  void notifier?.staff("FINANCE", { title: `Payée par ${NETWORK_LABEL[payment.network as Network] ?? "mobile money"} : ${order.code}`, body: formatFcfa(payment.amount), url: `/admin/commandes/${order.id}`, tag: `pay-${order.id}` });
  // Étape relue APRÈS l'écriture : une annulation arrivée pendant le paiement est vue ici ou par afterCancelled
  // (qui relit le paiement après l'annulation) ; la note est prise une seule fois par paiement.
  const after = await prisma.order.findUnique({ where: { id: order.id }, select: { status: true } });
  if (after?.status === "CANCELLED") await noteRefundForPayment(prisma, notifier, { ...payment, order }, CANCELLED_PAID, now);
  return updated;
}

const CANCELLED_PAID = "Commande annulée mais payée en mobile money";

// Remboursement noté pour UN paiement mobile money, une seule fois (MobilePayment.refundNotedAt pris d'abord) :
// la liste « À rembourser » des finances est remplie, et la direction prévenue.
export async function noteRefundForPayment(
  prisma: PrismaClient,
  notifier: Notifier | null,
  payment: { id: string; amount: number; order: { id: string; code: string } },
  reason: string,
  now = new Date(),
) {
  const { count } = await prisma.mobilePayment.updateMany({ where: { id: payment.id, status: "APPROVED", refundNotedAt: null }, data: { refundNotedAt: now } });
  if (!count) return false;
  await markRefundDue(prisma, payment.order.id, payment.amount, reason, now);
  void notifier?.staff("FINANCE", {
    title: `À rembourser : ${payment.order.code}`,
    body: `${reason} · ${formatFcfa(payment.amount)}`,
    url: `/admin/commandes/${payment.order.id}`,
    tag: `refund-${payment.id}`,
    alarm: true,
  });
  return true;
}

// Commande annulée (client, restaurant, annulation automatique, admin, partenaire) : chaque paiement mobile money
// validé est noté « à rembourser ». Le solde Zedeka se rend tout seul (src/walletCustomer.ts), il n'est pas compté.
export async function refundCancelledPayments(prisma: PrismaClient, notifier: Notifier | null, orderId: string, now = new Date()) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, code: true, status: true } });
  if (order?.status !== "CANCELLED") return 0;
  const payments = await prisma.mobilePayment.findMany({
    where: { orderId, status: "APPROVED", refundNotedAt: null, provider: { not: WALLET_PROVIDER } },
    select: { id: true, amount: true },
  });
  let noted = 0;
  for (const p of payments) if (await noteRefundForPayment(prisma, notifier, { ...p, order }, CANCELLED_PAID, now)) noted++;
  return noted;
}

// Remboursement dû au client (audit du 15 décembre 2026) : noté pour la liste « À rembourser » des finances, en
// plus de l'alerte. Un second motif sur la même commande s'ajoute au montant tant qu'elle n'est pas remboursée.
export async function markRefundDue(prisma: PrismaClient, orderId: string, amount: number, reason: string, now = new Date()) {
  if (amount <= 0) return;
  const existing = await prisma.orderRefund.findUnique({ where: { orderId } });
  if (!existing) {
    await prisma.orderRefund.create({ data: { orderId, amount, reason, dueAt: now } }).catch(async (e) => {
      if ((e as { code?: string }).code !== "P2002") throw e;
      await prisma.orderRefund.updateMany({ where: { orderId, refundedAt: null }, data: { amount: { increment: amount } } });
    });
    return;
  }
  if (existing.refundedAt) {
    // Déjà remboursée une fois : nouveau montant dû, l'ancien remboursement reste noté dans le motif.
    await prisma.orderRefund.update({
      where: { orderId },
      data: { amount, reason: `${reason} (déjà remboursé ${existing.amount} F le ${existing.refundedAt.toISOString().slice(0, 10)})`.slice(0, 300), dueAt: now, refundedAt: null, refundRef: null, refundedBy: null },
    });
    return;
  }
  await prisma.orderRefund.update({ where: { orderId }, data: { amount: { increment: amount }, reason: `${existing.reason} · ${reason}`.slice(0, 300) } });
}

// Vérifie auprès du fournisseur un paiement encore en attente.
export async function refreshPayment(prisma: PrismaClient, provider: PaymentProvider, notifier: Notifier | null, paymentId: string) {
  const payment = await prisma.mobilePayment.findUnique({ where: { id: paymentId } });
  if (!payment || payment.status !== "PENDING" || !payment.providerRef || payment.provider !== provider.name) return payment;
  const status = await provider.collectStatus(payment.providerRef).catch(() => "PENDING" as const);
  return applyCollect(prisma, notifier, payment.id, status);
}

// Chaque minute : paiements en attente vérifiés ; commandes mobile money sans paiement confirmé après
// PAYMENT_WINDOW_MS repassées en espèces (le livreur encaissera). Versements en attente vérifiés.
export async function sweepPayments(prisma: PrismaClient, provider: PaymentProvider, notifier: Notifier | null, now = new Date()) {
  const pending = await prisma.mobilePayment.findMany({ where: { status: "PENDING", provider: provider.name }, select: { id: true, createdAt: true }, take: 50 });
  for (const p of pending) {
    const r = await refreshPayment(prisma, provider, notifier, p.id);
    if (r?.status === "PENDING" && now.getTime() - p.createdAt.getTime() > PAYMENT_WINDOW_MS) {
      await expirePayment(prisma, provider, r, "Pas de validation sur le téléphone");
    }
  }
  const cutoff = new Date(now.getTime() - PAYMENT_WINDOW_MS);
  const stale = await prisma.order.findMany({
    where: {
      paymentMethod: "MOBILE_MONEY",
      paymentStatus: "UNPAID",
      status: { notIn: ["CANCELLED", "DELIVERED"] },
      createdAt: { lt: cutoff },
      mobilePayments: { none: { status: { in: ["PENDING", "APPROVED"] } } },
    },
    select: { id: true, code: true, restaurantId: true },
    take: 50,
  });
  for (const o of stale) {
    const { count } = await prisma.order.updateMany({ where: { id: o.id, paymentMethod: "MOBILE_MONEY", paymentStatus: "UNPAID" }, data: { paymentMethod: "CASH" } });
    if (!count) continue;
    void notifier?.staff("ORDERS", { title: `Paiement mobile non reçu : ${o.code}`, body: "Passée en espèces à la livraison", url: `/admin/commandes/${o.id}`, tag: `pay-${o.id}` });
  }
  // Filet : paiement validé d'une commande annulée, pas encore noté « à rembourser » (coupure pendant l'annulation).
  const missed = await prisma.mobilePayment.findMany({ where: { status: "APPROVED", refundNotedAt: null, provider: provider.name, order: { status: "CANCELLED" } }, select: { orderId: true }, take: 20 });
  for (const m of missed) await refundCancelledPayments(prisma, notifier, m.orderId, now);
  const transfers = await prisma.mobileTransfer.findMany({ where: { status: { in: OPEN_TRANSFER }, provider: provider.name, providerRef: { not: null } }, select: { id: true }, take: 30 });
  for (const t of transfers) await refreshTransfer(prisma, provider, notifier, t.id);
}

// ——— Versements ———

// Statuts qui bloquent un nouveau versement pour le même relevé (UNKNOWN : peut-être parti).
export const ACTIVE_TRANSFER_STATUSES = ["PENDING", "SENT", "UNKNOWN"];
// Verrou d'un relevé laissé par une demande interrompue avant la création du versement : repris après ce délai.
export const TRANSFER_LOCK_STALE_MS = 10 * 60_000;

// Réserve le relevé pour un seul versement (audit du 15 décembre 2026) : deux clics ou deux comptes en même temps
// ne versent pas deux fois. Prise atomique : updateMany sur un relevé non réglé et non verrouillé.
export async function claimSettlement(prisma: PrismaClient, settlementId: string, now = new Date()) {
  if (await prisma.mobileTransfer.count({ where: { settlementId, status: { in: ACTIVE_TRANSFER_STATUSES } } })) {
    throw new PaymentRuleError(409, "Un versement est déjà en cours pour ce relevé");
  }
  const s = await prisma.restaurantSettlement.findUnique({ where: { id: settlementId }, select: { transferLockedAt: true } });
  const lock = s?.transferLockedAt ?? null;
  if (lock && now.getTime() - lock.getTime() > TRANSFER_LOCK_STALE_MS) {
    await prisma.restaurantSettlement.updateMany({ where: { id: settlementId, transferLockedAt: lock }, data: { transferLockedAt: null } });
  }
  const { count } = await prisma.restaurantSettlement.updateMany({ where: { id: settlementId, paidAt: null, transferLockedAt: null }, data: { transferLockedAt: now } });
  if (!count) throw new PaymentRuleError(409, "Un versement est déjà en cours pour ce relevé");
}

const releaseSettlement = (prisma: PrismaClient, settlementId: string | null) =>
  settlementId ? prisma.restaurantSettlement.updateMany({ where: { id: settlementId, paidAt: null }, data: { transferLockedAt: null } }) : null;

export async function startTransfer(
  prisma: PrismaClient,
  provider: PaymentProvider,
  input: {
    kind: "RESTAURANT" | "DRIVER";
    settlementId?: string;
    driverId?: string;
    phone: string;
    name: string;
    amount: number;
    network: Network;
    note?: string;
    createdBy: string;
    idempotencyKey?: string;
  },
) {
  if (input.amount < 100) throw new PaymentRuleError(400, "Montant trop faible pour un versement");
  if (input.settlementId) await claimSettlement(prisma, input.settlementId);
  let transfer;
  try {
    transfer = await prisma.mobileTransfer.create({
      data: {
        kind: input.kind,
        settlementId: input.settlementId ?? null,
        driverId: input.driverId ?? null,
        provider: provider.name,
        network: input.network,
        phone: input.phone,
        name: input.name,
        amount: input.amount,
        note: input.note ?? null,
        createdBy: input.createdBy,
        idempotencyKey: input.idempotencyKey ?? null,
      },
    });
  } catch (e) {
    await releaseSettlement(prisma, input.settlementId ?? null);
    throw e;
  }
  let createdRef: string | null = null;
  try {
    const r = await provider.transfer({
      reference: transfer.id,
      amount: input.amount,
      phone: input.phone,
      network: input.network,
      name: input.name,
      description: input.note || `Zedeka ${input.kind === "RESTAURANT" ? "reversement" : "livreur"}`,
      onCreated: async (ref) => {
        createdRef = ref;
        await prisma.mobileTransfer.update({ where: { id: transfer.id }, data: { providerRef: ref } });
      },
    });
    if (r.providerRef !== createdRef) await prisma.mobileTransfer.update({ where: { id: transfer.id }, data: { providerRef: r.providerRef } });
    return applyTransfer(prisma, null, transfer.id, r.status);
  } catch (e) {
    const message = e instanceof ProviderError ? e.message : "Service de paiement injoignable";
    const ref = createdRef ?? (e instanceof ProviderError ? (e.providerRef ?? null) : null);
    // Versement créé chez le fournisseur sans réponse nette sur l'envoi : peut-être parti. État inconnu, relevé
    // toujours réservé ; la vérification ou la notification du fournisseur tranchera.
    if (ref && !(e instanceof ProviderError && e.definite)) {
      await prisma.mobileTransfer.update({ where: { id: transfer.id }, data: { status: "UNKNOWN", providerRef: ref, failure: message.slice(0, 200) } });
      throw new PaymentRuleError(502, `Versement peut-être envoyé (${message}) : revérifiez-le avant d'en refaire un`);
    }
    await prisma.mobileTransfer.update({ where: { id: transfer.id }, data: { status: "FAILED", failure: message.slice(0, 200), ...(ref ? { providerRef: ref } : {}) } });
    await releaseSettlement(prisma, input.settlementId ?? null);
    throw new PaymentRuleError(502, `Versement refusé : ${message}`);
  }
}

// Versements pas encore tranchés : en attente, ou état inconnu après une coupure.
const OPEN_TRANSFER = ["PENDING", "UNKNOWN"];

// La direction tranche un versement à l'état inconnu après contrôle sur le compte du fournisseur : pas parti.
// Le relevé est libéré pour un nouveau versement.
export async function abandonTransfer(prisma: PrismaClient, transferId: string, by: string, reason: string) {
  const t = await prisma.mobileTransfer.findUnique({ where: { id: transferId } });
  if (!t) return null;
  if (t.status !== "UNKNOWN") throw new PaymentRuleError(409, "Seul un versement à l'état inconnu se clôt à la main");
  const failed = await prisma.mobileTransfer.update({ where: { id: t.id }, data: { status: "FAILED", failure: `Non parti (vérifié par ${by}) : ${reason}`.slice(0, 200) } });
  await releaseSettlement(prisma, t.settlementId);
  return failed;
}

export async function applyTransfer(prisma: PrismaClient, notifier: Notifier | null, transferId: string, status: TransferStatus, detail?: string, now = new Date()) {
  const t = await prisma.mobileTransfer.findUnique({ where: { id: transferId } });
  if (!t || !OPEN_TRANSFER.includes(t.status) || status === "PENDING") return t;
  if (status === "FAILED") {
    const failed = await prisma.mobileTransfer.update({ where: { id: t.id }, data: { status: "FAILED", failure: (detail ?? "Échec chez l'opérateur").slice(0, 200) } });
    await releaseSettlement(prisma, t.settlementId);
    void notifier?.staff("FINANCE", { title: `Versement échoué : ${t.name}`, body: `${formatFcfa(t.amount)} · ${detail ?? "à refaire"}`, url: "/admin/finances", tag: `transfer-${t.id}` });
    return failed;
  }
  const sent = await prisma.mobileTransfer.update({ where: { id: t.id }, data: { status: "SENT", sentAt: now } });
  if (t.settlementId) {
    await prisma.restaurantSettlement.updateMany({
      where: { id: t.settlementId, paidAt: null },
      data: { paidAt: now, payoutMethod: "MOBILE_MONEY", payoutPhone: t.phone, payoutRef: `${t.provider.toUpperCase()}-${t.providerRef ?? t.id}`, paidBy: t.createdBy },
    });
  }
  return sent;
}

export async function refreshTransfer(prisma: PrismaClient, provider: PaymentProvider, notifier: Notifier | null, transferId: string) {
  const t = await prisma.mobileTransfer.findUnique({ where: { id: transferId } });
  if (!t || !OPEN_TRANSFER.includes(t.status) || !t.providerRef || t.provider !== provider.name) return t;
  const r = await provider.transferStatus(t.providerRef).catch(() => null);
  return r ? applyTransfer(prisma, notifier, t.id, r.status, r.detail) : t;
}
