import type { PrismaClient, WalletConfig } from "@prisma/client";
import type { Notifier } from "./notify.js";
import { type CollectStatus, type Network, type PaymentProvider, ProviderError } from "./payments/provider.js";
import { formatFcfa } from "./pricing.js";
import { available, postEntry, WALLET_PROVIDER, walletOf, WalletError } from "./wallet.js";
import { creditSale } from "./walletSplit.js";

// Solde client (PORTEFEUILLE.md §6, §7, §9) : recharge par mobile money, paiement d'une commande, remboursement.
// Aucune fonction ne sort de l'argent vers un numéro : un client n'a jamais de retrait (la base le refuse aussi).

export const TOPUP_WINDOW_MS = 15 * 60_000;
// Paiement par le solde, noté aussi dans MobilePayment pour le suivi de la commande (fournisseur « wallet »). Ces lignes
// ne comptent pas comme argent reçu en comptabilité : l'argent est entré à la recharge.
export { WALLET_PROVIDER };

type TopupSettings = Pick<WalletConfig, "walletEnabled" | "walletTopupMin" | "walletTopupMax" | "walletMaxBalance" | "walletDailyTopupMax" | "walletDailyTopupCount">;

// Début du jour à Lomé (UTC+0).
const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

export async function startTopup(
  prisma: PrismaClient,
  provider: PaymentProvider,
  settings: TopupSettings,
  customer: { id: string; name: string | null },
  input: { amount: number; phone: string; network: Network },
  now = new Date(),
) {
  if (!settings.walletEnabled) throw new WalletError(400, "Le solde Zedeka n'est pas encore disponible");
  const { amount } = input;
  if (!Number.isInteger(amount) || amount < settings.walletTopupMin || amount > settings.walletTopupMax) {
    throw new WalletError(400, `Recharge entre ${formatFcfa(settings.walletTopupMin)} et ${formatFcfa(settings.walletTopupMax)}`);
  }
  const wallet = await walletOf(prisma, "CUSTOMER", customer.id);
  if (wallet.frozenAt) throw new WalletError(409, "Ce solde est bloqué. Contactez Zedeka.");

  const today = await prisma.walletTopup.findMany({
    where: { walletId: wallet.id, createdAt: { gte: dayStart(now) }, status: { in: ["PENDING", "APPROVED"] } },
    select: { amount: true, status: true, createdAt: true },
  });
  const pending = today.filter((t) => t.status === "PENDING" && now.getTime() - t.createdAt.getTime() < TOPUP_WINDOW_MS);
  if (pending.length) throw new WalletError(429, "Une recharge attend déjà votre validation sur le téléphone");
  if (today.length >= settings.walletDailyTopupCount) throw new WalletError(429, `${settings.walletDailyTopupCount} recharges par jour au plus`);
  if (today.reduce((s, t) => s + t.amount, 0) + amount > settings.walletDailyTopupMax) {
    throw new WalletError(429, `Recharges limitées à ${formatFcfa(settings.walletDailyTopupMax)} par jour`);
  }
  if (wallet.balance + amount > settings.walletMaxBalance) {
    throw new WalletError(400, `Solde limité à ${formatFcfa(settings.walletMaxBalance)}`);
  }

  const topup = await prisma.walletTopup.create({ data: { walletId: wallet.id, provider: provider.name, network: input.network, phone: input.phone, amount, createdAt: now } });
  try {
    const r = await provider.collect({ reference: topup.id, amount, phone: input.phone, network: input.network, description: "Recharge du solde Zedeka", customerName: customer.name ?? "Client Zedeka" });
    const saved = await prisma.walletTopup.update({ where: { id: topup.id }, data: { providerRef: r.providerRef, status: r.status === "DECLINED" ? "DECLINED" : "PENDING" } });
    // Approuvée sur-le-champ : crédit par le même chemin qu'une notification.
    return r.status === "APPROVED" ? ((await applyTopup(prisma, null, saved.id, "APPROVED", now)) ?? saved) : saved;
  } catch (e) {
    const message = e instanceof ProviderError ? e.message : "Service de paiement injoignable";
    await prisma.walletTopup.update({ where: { id: topup.id }, data: { status: "DECLINED", failure: message.slice(0, 200) } });
    throw new WalletError(502, "Recharge impossible pour le moment. Réessayez dans quelques minutes.");
  }
}

// Résultat d'une recharge, toujours après relecture chez le fournisseur. Le solde n'est crédité qu'une fois (clé
// TOPUP:<recharge>), du montant de la transaction créée chez le fournisseur (le téléphone ne peut pas le changer).
export async function applyTopup(prisma: PrismaClient, notifier: Notifier | null, topupId: string, status: CollectStatus, now = new Date()) {
  const topup = await prisma.walletTopup.findUnique({ where: { id: topupId } });
  if (!topup || status === "PENDING") return topup;
  if (status === "DECLINED") {
    if (!["PENDING", "EXPIRED"].includes(topup.status)) return topup;
    return prisma.walletTopup.update({ where: { id: topup.id }, data: { status: "DECLINED", failure: topup.failure ?? "Refusée ou annulée sur le téléphone" } });
  }
  // Approuvée, même après expiration chez nous : l'argent est reçu, il doit être crédité.
  if (topup.status !== "APPROVED") {
    await prisma.walletTopup.updateMany({ where: { id: topup.id, status: { not: "APPROVED" } }, data: { status: "APPROVED", approvedAt: now, failure: null } });
  }
  await creditTopup(prisma, notifier, topup.id);
  return prisma.walletTopup.findUnique({ where: { id: topup.id } });
}

async function creditTopup(prisma: PrismaClient, notifier: Notifier | null, topupId: string) {
  const topup = await prisma.walletTopup.findUnique({ where: { id: topupId } });
  if (!topup || topup.status !== "APPROVED") return;
  try {
    await postEntry(prisma, { walletId: topup.walletId, kind: "TOPUP", amount: topup.amount, key: `TOPUP:${topup.id}`, topupId: topup.id, createdBy: topup.provider });
  } catch (e) {
    // Solde gelé : l'argent est reçu mais pas crédité. Le rattrapage réessaie ; la direction est prévenue.
    if (!(e instanceof WalletError)) throw e;
    void notifier?.staff("FINANCE", { title: "Recharge reçue, solde non crédité", body: `${formatFcfa(topup.amount)} · ${e.message}`, url: "/admin/portefeuilles", tag: `topup-${topup.id}` });
  }
}

export async function refreshTopup(prisma: PrismaClient, provider: PaymentProvider, notifier: Notifier | null, topupId: string, now = new Date()) {
  const t = await prisma.walletTopup.findUnique({ where: { id: topupId } });
  // Expirée chez nous mais validée tard sur le téléphone (notification du fournisseur) : l'argent est reçu, on crédite.
  if (!t || !["PENDING", "EXPIRED"].includes(t.status) || !t.providerRef || t.provider !== provider.name) return t;
  const status = await provider.collectStatus(t.providerRef).catch(() => "PENDING" as const);
  return applyTopup(prisma, notifier, t.id, status, now);
}

// ——— Paiement d'une commande ———

type PayableOrder = { id: string; code: string; total: number; status: string; paymentStatus: string; customerId: string | null };

// Le PIN est vérifié par la route avant l'appel. Le solde paie tout le total ou rien.
export async function payOrderFromWallet(prisma: PrismaClient, notifier: Notifier | null, settings: Pick<WalletConfig, "walletEnabled"> & Partial<Pick<WalletConfig, "walletSplitEnabled">>, customerId: string, order: PayableOrder, now = new Date()) {
  if (!settings.walletEnabled) throw new WalletError(400, "Le solde Zedeka n'est pas encore disponible");
  if (order.customerId !== customerId) throw new WalletError(403, "Payez depuis le compte qui a commandé");
  if (order.status === "CANCELLED") throw new WalletError(409, "Commande annulée : rien à payer");
  if (order.status === "DELIVERED") throw new WalletError(409, "Commande déjà livrée");
  if (order.paymentStatus === "PAID") throw new WalletError(409, "Commande déjà payée");
  if (order.total <= 0) throw new WalletError(409, "Rien à payer pour cette commande");
  const wallet = await walletOf(prisma, "CUSTOMER", customerId);
  if (wallet.frozenAt) throw new WalletError(409, "Ce solde est bloqué. Contactez Zedeka.");
  if (available(wallet) < order.total) throw new WalletError(409, `Solde insuffisant : ${formatFcfa(available(wallet))} pour ${formatFcfa(order.total)}`);

  // Débit d'abord (atomique, une seule fois par commande), puis la commande passe payée.
  const { entry } = await postEntry(prisma, { walletId: wallet.id, kind: "PAYMENT", amount: -order.total, key: `PAY:${order.id}`, orderId: order.id, createdBy: "client" });
  const paid = await markPaidByWallet(prisma, notifier, order.id, -entry.amount, now);
  // Part du restaurant ou du marchand, bloquée jusqu'à la livraison. Une erreur ici n'annule pas le paiement du client :
  // le rattrapage de chaque minute la crédite.
  if (paid && settings.walletSplitEnabled) await creditSale(prisma, notifier, { walletSplitEnabled: true }, order.id, now).catch((e) => console.error("part au solde", order.id, e));
  return entry;
}

// Commande débitée sur le solde : payée, le livreur n'encaisse rien. Appelé aussi par le rattrapage. Déjà payée
// autrement entre-temps (mobile money) : le débit est rendu sur le solde.
export async function markPaidByWallet(prisma: PrismaClient, notifier: Notifier | null, orderId: string, amount: number, now = new Date()) {
  const { count } = await prisma.order.updateMany({ where: { id: orderId, paymentStatus: "UNPAID" }, data: { paymentStatus: "PAID", paymentMethod: "MOBILE_MONEY" } });
  const already = await prisma.mobilePayment.findFirst({ where: { orderId, provider: WALLET_PROVIDER } });
  if (count) {
    if (!already) await prisma.mobilePayment.create({ data: { orderId, provider: WALLET_PROVIDER, network: "WALLET", phone: "", amount, status: "APPROVED", approvedAt: now } });
    return true;
  }
  if (already) return true; // payée par le solde lors d'un passage précédent
  const wallet = await prisma.walletEntry.findUnique({ where: { key: `PAY:${orderId}` }, select: { walletId: true } });
  if (wallet) {
    await postEntry(prisma, { walletId: wallet.walletId, kind: "REFUND", amount, key: `REFUND:${orderId}:DOUBLE`, orderId, note: "Commande déjà payée autrement", createdBy: "Zedeka" });
    void notifier?.staff("FINANCE", { title: "Solde rendu : commande déjà payée", body: formatFcfa(amount), url: `/admin/commandes/${orderId}`, tag: `wallet-double-${orderId}` });
  }
  return false;
}

// ——— Remboursements et rattrapage (chaque minute) ———

// Ce que le client a payé avec son solde pour une commande, moins ce qui lui a déjà été rendu.
async function refundableOf(prisma: PrismaClient, orderId: string) {
  const entries = await prisma.walletEntry.findMany({ where: { orderId, kind: { in: ["PAYMENT", "REFUND"] } }, select: { kind: true, amount: true, walletId: true } });
  const pay = entries.find((e) => e.kind === "PAYMENT");
  if (!pay) return null;
  const refunded = entries.filter((e) => e.kind === "REFUND").reduce((s, e) => s + e.amount, 0);
  return { walletId: pay.walletId, paid: -pay.amount, left: -pay.amount - refunded };
}

export async function sweepCustomerWallets(prisma: PrismaClient, provider: PaymentProvider | null, notifier: Notifier | null, now = new Date()) {
  // 1. Recharges en attente : relues chez le fournisseur, expirées après 15 min.
  if (provider) {
    const pending = await prisma.walletTopup.findMany({ where: { status: "PENDING", provider: provider.name }, select: { id: true, createdAt: true }, take: 50 });
    for (const p of pending) {
      const r = await refreshTopup(prisma, provider, notifier, p.id, now);
      if (r?.status === "PENDING" && now.getTime() - p.createdAt.getTime() > TOPUP_WINDOW_MS) {
        await prisma.walletTopup.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "EXPIRED", failure: "Pas de validation sur le téléphone" } });
      }
    }
  }
  // 2. Recharges approuvées pas encore créditées (coupure, solde gelé débloqué depuis).
  const approved = await prisma.walletTopup.findMany({ where: { status: "APPROVED", approvedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, select: { id: true }, take: 200 });
  const credited = new Set(
    (await prisma.walletEntry.findMany({ where: { kind: "TOPUP", topupId: { in: approved.map((t) => t.id) } }, select: { topupId: true } })).map((e) => e.topupId),
  );
  for (const t of approved) if (!credited.has(t.id)) await creditTopup(prisma, notifier, t.id);

  // 3. Commandes débitées sur le solde : payées (coupure entre le débit et la commande), ou remboursées si annulées.
  const since = new Date(now.getTime() - 3 * 86_400_000);
  const paid = await prisma.walletEntry.findMany({ where: { kind: "PAYMENT", createdAt: { gte: since } }, select: { orderId: true, amount: true }, take: 500 });
  const ids = paid.map((p) => p.orderId).filter((id): id is string => !!id);
  if (!ids.length) return;
  const orders = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, status: true, paymentStatus: true } });
  for (const o of orders) {
    const p = paid.find((x) => x.orderId === o.id)!;
    if (o.status === "CANCELLED") {
      await refundCancelled(prisma, notifier, o.id, o.code);
      continue;
    }
    if (o.paymentStatus === "UNPAID") await markPaidByWallet(prisma, notifier, o.id, -p.amount, now);
  }
  // 4. Plats retirés par le restaurant sur une commande payée avec le solde : rendu sur le solde.
  const due = await prisma.orderRefund.findMany({ where: { refundedAt: null, orderId: { in: ids } }, select: { orderId: true, amount: true, dueAt: true } });
  for (const r of due) {
    const left = await refundableOf(prisma, r.orderId);
    if (!left) continue;
    const amount = Math.min(r.amount, left.left);
    if (amount > 0) {
      await postEntry(prisma, { walletId: left.walletId, kind: "REFUND", amount, key: `REFUND:${r.orderId}:EDIT:${r.dueAt.getTime()}`, orderId: r.orderId, note: "Commande modifiée par le restaurant", createdBy: "Zedeka" });
    }
    await prisma.orderRefund.updateMany({ where: { orderId: r.orderId, refundedAt: null }, data: { refundedAt: now, refundRef: "SOLDE-ZEDEKA", refundedBy: "Automatique (solde)" } });
  }
}

// Commande annulée payée avec le solde : tout ce qui reste est rendu, une seule fois (clé REFUND:<commande>:CANCEL).
export async function refundCancelled(prisma: PrismaClient, notifier: Notifier | null, orderId: string, code: string, now = new Date()) {
  const left = await refundableOf(prisma, orderId);
  if (!left) return null;
  if (left.left > 0) {
    const { created } = await postEntry(prisma, { walletId: left.walletId, kind: "REFUND", amount: left.left, key: `REFUND:${orderId}:CANCEL`, orderId, note: `Commande ${code} annulée`, createdBy: "Zedeka" });
    if (created) void notifier?.staff("FINANCE", { title: `Remboursé sur le solde : ${code}`, body: formatFcfa(left.left), url: `/admin/commandes/${orderId}`, tag: `wallet-refund-${orderId}` });
  }
  await prisma.orderRefund.updateMany({ where: { orderId, refundedAt: null }, data: { refundedAt: now, refundRef: "SOLDE-ZEDEKA", refundedBy: "Automatique (solde)" } });
  return left;
}
