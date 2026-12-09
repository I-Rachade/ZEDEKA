import type { PrismaClient } from "@prisma/client";
import type { Notifier } from "../notify.js";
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
    throw new PaymentRuleError(429, "Une demande est déjà envoyée sur votre téléphone : validez-la ou réessayez dans une minute");
  }
  if (last?.status === "PENDING") await prisma.mobilePayment.update({ where: { id: last.id }, data: { status: "EXPIRED", failure: "Remplacée par une nouvelle demande" } });

  const payment = await prisma.mobilePayment.create({
    data: { orderId: order.id, provider: provider.name, network: input.network, phone: input.phone, amount: order.total },
  });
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

// Résultat d'un paiement (notification ou vérification). Une commande n'est payée que si le montant confirmé couvre
// son total au moment de la confirmation.
export async function applyCollect(prisma: PrismaClient, notifier: Notifier | null, paymentId: string, status: CollectStatus, now = new Date()) {
  const payment = await prisma.mobilePayment.findUnique({ where: { id: paymentId }, include: { order: { select: { id: true, code: true, total: true, paymentStatus: true, status: true } } } });
  if (!payment || payment.status === status || payment.status === "APPROVED") return payment;
  if (status === "PENDING") return payment;
  if (status === "DECLINED") {
    return prisma.mobilePayment.update({ where: { id: payment.id }, data: { status: "DECLINED", failure: payment.failure ?? "Refusé ou annulé sur le téléphone" } });
  }
  const updated = await prisma.mobilePayment.update({ where: { id: payment.id }, data: { status: "APPROVED", approvedAt: now } });
  const order = payment.order;
  if (payment.amount >= order.total) {
    // Payée même si elle était repassée en espèces entre-temps : le livreur n'a alors plus rien à encaisser.
    await prisma.order.updateMany({ where: { id: order.id, paymentStatus: "UNPAID" }, data: { paymentStatus: "PAID", paymentMethod: "MOBILE_MONEY" } });
    void notifier?.staff("FINANCE", { title: `Payée par ${NETWORK_LABEL[payment.network as Network] ?? "mobile money"} : ${order.code}`, body: formatFcfa(payment.amount), url: `/admin/commandes/${order.id}`, tag: `pay-${order.id}` });
    if (order.status === "CANCELLED") {
      void notifier?.staff("FINANCE", { title: `À rembourser : ${order.code}`, body: `Commande annulée mais payée ${formatFcfa(payment.amount)}`, url: `/admin/commandes/${order.id}`, tag: `refund-${order.id}` });
    }
  } else {
    void notifier?.staff("FINANCE", { title: `Paiement incomplet : ${order.code}`, body: `${formatFcfa(payment.amount)} reçus pour ${formatFcfa(order.total)}`, url: `/admin/commandes/${order.id}`, tag: `pay-${order.id}` });
  }
  return updated;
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
      await prisma.mobilePayment.update({ where: { id: p.id }, data: { status: "EXPIRED", failure: "Pas de validation sur le téléphone" } });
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
  const transfers = await prisma.mobileTransfer.findMany({ where: { status: "PENDING", provider: provider.name, providerRef: { not: null } }, select: { id: true }, take: 30 });
  for (const t of transfers) await refreshTransfer(prisma, provider, notifier, t.id);
}

// ——— Versements ———

export async function startTransfer(
  prisma: PrismaClient,
  provider: PaymentProvider,
  input: { kind: "RESTAURANT" | "DRIVER"; settlementId?: string; driverId?: string; phone: string; name: string; amount: number; network: Network; note?: string; createdBy: string },
) {
  if (input.amount < 100) throw new PaymentRuleError(400, "Montant trop faible pour un versement");
  const transfer = await prisma.mobileTransfer.create({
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
    },
  });
  try {
    const r = await provider.transfer({ reference: transfer.id, amount: input.amount, phone: input.phone, network: input.network, name: input.name, description: input.note || `Zedeka ${input.kind === "RESTAURANT" ? "reversement" : "livreur"}` });
    await prisma.mobileTransfer.update({ where: { id: transfer.id }, data: { providerRef: r.providerRef } });
    return applyTransfer(prisma, null, transfer.id, r.status);
  } catch (e) {
    const message = e instanceof ProviderError ? e.message : "Service de paiement injoignable";
    await prisma.mobileTransfer.update({ where: { id: transfer.id }, data: { status: "FAILED", failure: message.slice(0, 200) } });
    throw new PaymentRuleError(502, `Versement refusé : ${message}`);
  }
}

export async function applyTransfer(prisma: PrismaClient, notifier: Notifier | null, transferId: string, status: TransferStatus, detail?: string, now = new Date()) {
  const t = await prisma.mobileTransfer.findUnique({ where: { id: transferId } });
  if (!t || t.status !== "PENDING" || status === "PENDING") return t;
  if (status === "FAILED") {
    const failed = await prisma.mobileTransfer.update({ where: { id: t.id }, data: { status: "FAILED", failure: (detail ?? "Échec chez l'opérateur").slice(0, 200) } });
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
  if (!t || t.status !== "PENDING" || !t.providerRef || t.provider !== provider.name) return t;
  const r = await provider.transferStatus(t.providerRef).catch(() => null);
  return r ? applyTransfer(prisma, notifier, t.id, r.status, r.detail) : t;
}
