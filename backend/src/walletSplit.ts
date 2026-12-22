import type { Prisma, PrismaClient, WalletConfig } from "@prisma/client";
import type { Notifier } from "./notify.js";
import { formatFcfa } from "./pricing.js";
import { postEntry, type OwnerType, WALLET_PROVIDER, walletOf, WalletError } from "./wallet.js";

// Part des restaurants et des marchands sur leur solde (PORTEFEUILLE.md §8 et §9, décisions du 22 décembre 2026).
//
// - Créditée au paiement par le solde client, mais BLOQUÉE (held) : elle ne peut pas être retirée.
// - Débloquée à la livraison (RELEASE), annulée à l'annulation (REVERSAL), ajustée si la commande change avant.
// - Part = payé − livraison − frais en plus − commission. Les promos sont à la charge du restaurant (décision de
//   Rachade) : elles baissent le payé, donc la part.
// - Une commande créditée ainsi porte walletSplitAt : elle sort des relevés et des reversements de colis, pour ne
//   jamais être payée deux fois.
//
// Chaque mouvement a une clé unique : relancer (rattrapage chaque minute) ne crédite jamais deux fois. Sans
// transaction sur D1, l'ordre est choisi pour qu'une coupure ne fasse jamais payer deux fois : la commande est d'abord
// marquée (elle sort des relevés), puis le solde est crédité ; le rattrapage termine ce qui manque.

type SplitOrder = {
  id: string;
  code: string;
  status: string;
  total: number;
  deliveryFee: number;
  extraFee: number;
  commission: number;
  discount: number;
  referralCredit: boolean;
  plusApplied: boolean;
  loyaltyRedeemed: number;
  restaurantId: string | null;
  merchantId: string | null;
  walletSplitAt: Date | null;
};

const SPLIT_SELECT = {
  id: true,
  code: true,
  status: true,
  total: true,
  deliveryFee: true,
  extraFee: true,
  commission: true,
  discount: true,
  referralCredit: true,
  plusApplied: true,
  loyaltyRedeemed: true,
  restaurantId: true,
  merchantId: true,
  walletSplitAt: true,
} satisfies Prisma.OrderSelect;

// Commandes qu'on peut créditer : payées par le solde, d'un restaurant ou d'un marchand, pas déjà réglées autrement.
const SPLITTABLE: Prisma.OrderWhereInput = {
  walletSplitAt: null,
  paymentStatus: "PAID",
  status: { not: "CANCELLED" },
  settlementId: null,
  merchantPayoutId: null,
  paidFromDeposit: false,
  paidByDriver: false,
  OR: [{ restaurantId: { not: null } }, { merchantId: { not: null } }],
  mobilePayments: { some: { provider: WALLET_PROVIDER, status: "APPROVED" } },
};

export function ownerOf(o: { restaurantId: string | null; merchantId: string | null }): { type: OwnerType; id: string } | null {
  if (o.restaurantId) return { type: "RESTAURANT", id: o.restaurantId };
  if (o.merchantId) return { type: "MERCHANT", id: o.merchantId };
  return null;
}

// Part du pro : jamais plus que ce que le client a payé avec son solde (moins ce qui lui a été rendu), jamais négative.
type ShareInput = Pick<SplitOrder, "total" | "deliveryFee" | "extraFee" | "commission"> &
  Partial<Pick<SplitOrder, "discount" | "referralCredit" | "plusApplied" | "loyaltyRedeemed">>;

// Livraison offerte par Zedeka (Zedeka+, parrainage, points de fidélité) : payée par Zedeka, elle ne baisse pas la part
// du restaurant (décision du 22 décembre 2026). Les codes promo, eux, restent à la charge du restaurant.
export function zedekaDeliveryGift(o: ShareInput) {
  return o.referralCredit || o.plusApplied || (o.loyaltyRedeemed ?? 0) > 0 ? Math.min(o.discount ?? 0, o.deliveryFee) : 0;
}

export function shareOf(o: ShareInput, paidNet: number) {
  return Math.max(0, Math.min(o.total, paidNet) + zedekaDeliveryGift(o) - o.deliveryFee - o.extraFee - o.commission);
}

async function paidNetOf(prisma: PrismaClient, orderId: string) {
  const entries = await prisma.walletEntry.findMany({ where: { orderId, kind: { in: ["PAYMENT", "REFUND"] } }, select: { amount: true, wallet: { select: { ownerType: true } } } });
  return -entries.filter((e) => e.wallet.ownerType === "CUSTOMER").reduce((s, e) => s + e.amount, 0);
}

// Crédite la part d'une commande payée par le solde (appelé au paiement, puis par le rattrapage).
export async function creditSale(prisma: PrismaClient, notifier: Notifier | null, settings: Pick<WalletConfig, "walletSplitEnabled">, orderId: string, now = new Date()) {
  if (!settings.walletSplitEnabled) return null;
  const { count } = await prisma.order.updateMany({ where: { id: orderId, ...SPLITTABLE }, data: { walletSplitAt: now } });
  if (!count) {
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { walletSplitAt: true } });
    if (!o?.walletSplitAt) return null; // pas concernée
  }
  return settleSplit(prisma, notifier, orderId, now);
}

// Met le solde du pro d'accord avec la commande : part due tant qu'elle n'est pas livrée, rien si elle est annulée,
// déblocage à la livraison. Peut être relancé sans risque.
export async function settleSplit(prisma: PrismaClient, notifier: Notifier | null, orderId: string, _now = new Date()) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: SPLIT_SELECT });
  if (!order?.walletSplitAt) return null;
  const owner = ownerOf(order);
  if (!owner) return null;
  const wallet = await walletOf(prisma, owner.type, owner.id);
  const entries = await prisma.walletEntry.findMany({ where: { walletId: wallet.id, orderId, kind: { in: ["SALE", "REVERSAL", "RELEASE"] } }, select: { kind: true, amount: true } });
  if (entries.some((e) => e.kind === "RELEASE")) return { released: true, share: entries.reduce((s, e) => s + e.amount, 0) };

  const credited = entries.reduce((s, e) => s + e.amount, 0);
  const target = order.status === "CANCELLED" ? 0 : shareOf(order, await paidNetOf(prisma, orderId));
  const step = entries.length; // numéro du prochain mouvement : même clé si deux passages se croisent
  try {
    if (target > credited) {
      await postEntry(prisma, { walletId: wallet.id, kind: "SALE", amount: target - credited, heldDelta: target - credited, key: `SALE:${orderId}:${step}`, orderId, note: `Commande ${order.code}`, createdBy: "Zedeka" });
    } else if (target < credited) {
      const why = order.status === "CANCELLED" ? "annulée" : "modifiée";
      await postEntry(prisma, { walletId: wallet.id, kind: "REVERSAL", amount: target - credited, heldDelta: target - credited, key: `REVERSAL:${orderId}:${step}`, orderId, note: `Commande ${order.code} ${why}`, createdBy: "Zedeka" });
    }
    if (order.status === "DELIVERED" && target > 0) {
      await postEntry(prisma, { walletId: wallet.id, kind: "RELEASE", amount: 0, heldDelta: -target, key: `RELEASE:${orderId}`, orderId, note: `Commande ${order.code} livrée`, createdBy: "Zedeka" });
      return { released: true, share: target };
    }
  } catch (e) {
    // Solde du pro gelé : la part attend (la commande reste hors relevé), la finance est prévenue.
    if (e instanceof WalletError && e.code === "WALLET_FROZEN") {
      void notifier?.staff("FINANCE", { title: "Part en attente : solde gelé", body: `Commande ${order.code} · ${formatFcfa(target)}`, url: "/admin/portefeuilles", tag: `wallet-split-frozen-${orderId}` });
      return null;
    }
    throw e;
  }
  return { released: false, share: target };
}

// Rattrapage (chaque minute) : nouvelles commandes à créditer, ventes à ajuster, débloquer ou annuler.
export async function sweepSplits(prisma: PrismaClient, notifier: Notifier | null, settings: Pick<WalletConfig, "walletSplitEnabled">, now = new Date()) {
  const ids = new Set<string>();
  if (settings.walletSplitEnabled) {
    const fresh = await prisma.order.findMany({ where: { ...SPLITTABLE, createdAt: { gte: new Date(now.getTime() - 14 * 86_400_000) } }, select: { id: true }, take: 100 });
    for (const o of fresh) {
      await creditSale(prisma, notifier, settings, o.id, now).catch((e) => console.error("part au solde", o.id, e));
    }
  }
  // Commandes déjà marquées, encore en cours ou récentes (crédit pas encore écrit après une coupure).
  const open = await prisma.order.findMany({
    where: { walletSplitAt: { not: null }, OR: [{ status: { notIn: ["DELIVERED", "CANCELLED"] } }, { walletSplitAt: { gte: new Date(now.getTime() - 2 * 86_400_000) } }] },
    select: { id: true },
    take: 300,
  });
  open.forEach((o) => ids.add(o.id));
  // Toute part encore bloquée sur une commande livrée ou annulée (quel que soit son âge).
  const held = await prisma.walletEntry.groupBy({
    by: ["orderId"],
    where: { kind: { in: ["SALE", "REVERSAL", "RELEASE"] }, orderId: { not: null } },
    _sum: { heldDelta: true },
    having: { heldDelta: { _sum: { not: 0 } } },
  });
  held.forEach((h) => h.orderId && ids.add(h.orderId));
  for (const id of ids) {
    await settleSplit(prisma, notifier, id, now).catch((e) => console.error("part au solde", id, e));
  }
  return ids.size;
}

// ——— Gains des livreurs indépendants (PORTEFEUILLE.md §3, décision du 22 décembre 2026) ———
//
// À la livraison, sa part (Order.driverEarning, primes comprises) est créditée sur son solde, disponible tout de suite
// (EARNING:<commande>:<n>). Seulement pour les courses livrées depuis l'ouverture (walletSplitSince) : les anciennes
// restent payées comme avant, jamais deux fois. Un salarié n'a pas de part par course (driverEarning = 0).
export async function sweepEarnings(prisma: PrismaClient, settings: Pick<WalletConfig, "walletSplitEnabled" | "walletSplitSince">, now = new Date()) {
  if (!settings.walletSplitEnabled || !settings.walletSplitSince) return 0;
  const since = new Date(Math.max(settings.walletSplitSince.getTime(), now.getTime() - 7 * 86_400_000));
  const orders = await prisma.order.findMany({
    where: { status: "DELIVERED", deliveredAt: { gte: since }, driverEarning: { gt: 0 }, driver: { employment: "FREELANCE" } },
    select: { id: true, code: true, driverId: true, driverEarning: true },
    take: 500,
  });
  if (!orders.length) return 0;
  const earned = await prisma.walletEntry.groupBy({ by: ["orderId"], where: { kind: "EARNING", orderId: { in: orders.map((o) => o.id) } }, _sum: { amount: true }, _count: { _all: true } });
  let credited = 0;
  for (const o of orders) {
    const got = earned.find((e) => e.orderId === o.id);
    const missing = o.driverEarning - (got?._sum.amount ?? 0);
    if (missing <= 0 || !o.driverId) continue; // une baisse après coup ne reprend rien : la direction corrige à la main
    const wallet = await walletOf(prisma, "DRIVER", o.driverId);
    await postEntry(prisma, { walletId: wallet.id, kind: "EARNING", amount: missing, key: `EARNING:${o.id}:${got?._count._all ?? 0}`, orderId: o.id, note: `Course ${o.code}`, createdBy: "Zedeka" })
      .then(() => credited++)
      .catch((e) => console.error("gain livreur", o.id, e));
  }
  return credited;
}
