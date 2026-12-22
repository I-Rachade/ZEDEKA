import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { SETTLED_BY_STATEMENT } from "./orderFlow.js";
import { ProviderError, type PaymentProvider, type TransferStatus } from "./payments/provider.js";
import { proWalletRouter, driverWalletAccess, restaurantWalletAccess } from "./routes/walletPro.js";
import { hashPin } from "./pin.js";
import { realDb } from "./testing/realDb.js";
import { available, walletOf } from "./wallet.js";
import { payOrderFromWallet, sweepCustomerWallets } from "./walletCustomer.js";
import { resolvePayout, startPayout, sweepPayouts } from "./walletPayout.js";
import { shareOf, sweepEarnings, sweepSplits } from "./walletSplit.js";

// Part des restaurants et marchands, puis retraits (PORTEFEUILLE.md §8 à §10), sur une vraie base SQLite.
const NOW = new Date("2026-12-22T12:00:00Z");
const ON = { walletEnabled: true, walletSplitEnabled: true };
const PAYOUT = { walletSplitEnabled: true, walletPayoutMin: 1000, walletDailyPayoutCount: 3 };
let prisma: PrismaClient;

async function foodOrder(id: string, o: { subtotal: number; deliveryFee: number; commission: number; discount?: number }) {
  const total = o.subtotal + o.deliveryFee - (o.discount ?? 0);
  return prisma.order.create({
    data: { id, code: `ZD-${id}`, zoneId: "z1", restaurantId: "r1", customerId: "c1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "MOBILE_MONEY", total, ...o },
  });
}
const pay = (o: { id: string; code: string; total: number }) =>
  payOrderFromWallet(prisma, null, ON, "c1", { ...o, status: "PENDING", paymentStatus: "UNPAID", customerId: "c1" }, NOW);
const resto = () => walletOf(prisma, "RESTAURANT", "r1");

beforeEach(async () => {
  prisma = await realDb();
  await prisma.walletConfig.update({ where: { id: 1 }, data: { walletEnabled: true, walletSplitEnabled: true } });
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.customer.create({ data: { id: "c1", phone: "+22890112233", name: "Ama" } });
  await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000001", address: "Bè", payoutPhone: "+22890000001", pinHash: await hashPin("4826") } });
  const w = await walletOf(prisma, "CUSTOMER", "c1");
  await prisma.walletEntry.create({ data: { walletId: w.id, kind: "TOPUP", amount: 50000, key: "seed" } });
});

describe("part du restaurant", () => {
  it("formule : payé − livraison − commission ; la promo baisse la part", () => {
    expect(shareOf({ total: 5500, deliveryFee: 500, extraFee: 0, commission: 250 }, 5500)).toBe(4750);
    expect(shareOf({ total: 4500, deliveryFee: 500, extraFee: 0, commission: 250 }, 4500)).toBe(3750);
    expect(shareOf({ total: 500, deliveryFee: 500, extraFee: 0, commission: 250 }, 500)).toBe(0);
  });

  it("livraison offerte par Zedeka (Zedeka+, parrainage, points) : la part du restaurant ne baisse pas", () => {
    const base = { total: 5000, deliveryFee: 500, extraFee: 0, commission: 250, discount: 500 };
    expect(shareOf({ ...base, plusApplied: true }, 5000)).toBe(4750);
    expect(shareOf({ ...base, referralCredit: true }, 5000)).toBe(4750);
    expect(shareOf({ ...base, loyaltyRedeemed: 300 }, 5000)).toBe(4750);
    // Zedeka+ partiel : seule la part offerte de la livraison est rendue au restaurant.
    expect(shareOf({ ...base, total: 5250, discount: 250, plusApplied: true }, 5250)).toBe(4750);
    // Code promo (même payé par Zedeka) : toujours à la charge du restaurant.
    expect(shareOf({ ...base }, 5000)).toBe(4250);
  });

  it("créditée au paiement mais bloquée, sortie des relevés", async () => {
    const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
    await pay(o);
    const w = await resto();
    expect(w).toMatchObject({ balance: 4750, held: 4750 });
    expect(available(w)).toBe(0);
    expect(await prisma.order.count({ where: { id: "o1", ...SETTLED_BY_STATEMENT } })).toBe(0);
  });

  it("réglage coupé : rien sur le solde du restaurant, la commande reste dans les relevés", async () => {
    await prisma.walletConfig.update({ where: { id: 1 }, data: { walletSplitEnabled: false } });
    const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
    await payOrderFromWallet(prisma, null, { walletEnabled: true, walletSplitEnabled: false }, "c1", { ...o, status: "PENDING", paymentStatus: "UNPAID", customerId: "c1" }, NOW);
    await sweepSplits(prisma, null, { walletSplitEnabled: false }, NOW);
    expect((await resto()).balance).toBe(0);
    expect(await prisma.order.count({ where: { id: "o1", ...SETTLED_BY_STATEMENT } })).toBe(1);
  });

  it("livrée : débloquée une seule fois, même après plusieurs rattrapages", async () => {
    const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
    await pay(o);
    await prisma.order.update({ where: { id: "o1" }, data: { status: "DELIVERED", deliveredAt: NOW } });
    for (let i = 0; i < 3; i++) await sweepSplits(prisma, null, ON, NOW);
    const w = await resto();
    expect(w).toMatchObject({ balance: 4750, held: 0 });
    expect(await prisma.walletEntry.count({ where: { kind: "RELEASE" } })).toBe(1);
  });

  it("annulée avant livraison : part retirée, client remboursé", async () => {
    const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
    await pay(o);
    await prisma.order.update({ where: { id: "o1" }, data: { status: "CANCELLED" } });
    await sweepCustomerWallets(prisma, null, null, NOW);
    await sweepSplits(prisma, null, ON, NOW);
    await sweepSplits(prisma, null, ON, NOW);
    expect(await resto()).toMatchObject({ balance: 0, held: 0 });
    expect((await walletOf(prisma, "CUSTOMER", "c1")).balance).toBe(50000);
  });

  it("plat retiré par le restaurant : client remboursé de la différence, part baissée d'autant", async () => {
    const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
    await pay(o);
    await prisma.order.update({ where: { id: "o1" }, data: { subtotal: 3000, total: 3500, commission: 150 } });
    await prisma.orderRefund.create({ data: { orderId: "o1", amount: 2000, reason: "Plat épuisé", dueAt: NOW } });
    await sweepCustomerWallets(prisma, null, null, NOW);
    await sweepSplits(prisma, null, ON, NOW);
    expect(await resto()).toMatchObject({ balance: 2850, held: 2850 });
    expect((await walletOf(prisma, "CUSTOMER", "c1")).balance).toBe(50000 - 3500);
  });

  it("solde du restaurant gelé : la part attend et arrive au dégel", async () => {
    const w = await resto();
    await prisma.wallet.update({ where: { id: w.id }, data: { frozenAt: NOW, frozenReason: "test", frozenBy: "test" } });
    const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
    await pay(o);
    expect((await resto()).balance).toBe(0);
    expect(await prisma.order.count({ where: { id: "o1", ...SETTLED_BY_STATEMENT } })).toBe(0);
    await prisma.wallet.update({ where: { id: w.id }, data: { frozenAt: null } });
    await sweepSplits(prisma, null, ON, NOW);
    expect((await resto()).held).toBe(4750);
  });
});

function fakeTransfer(result: TransferStatus | Error = "SENT") {
  const state = { sent: [] as number[], status: (result instanceof Error ? "PENDING" : result) as TransferStatus };
  const provider = {
    name: "fedapay",
    live: false,
    transfer: async (i: { amount: number; onCreated?: (ref: string) => Promise<void> }) => {
      await i.onCreated?.("T1");
      if (result instanceof Error) throw result;
      state.sent.push(i.amount);
      return { providerRef: "T1", status: result };
    },
    transferStatus: async () => ({ providerRef: "T1", status: state.status }),
  } as unknown as PaymentProvider;
  return { provider, state };
}

async function releasedShare() {
  const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
  await pay(o);
  await prisma.order.update({ where: { id: "o1" }, data: { status: "DELIVERED", deliveredAt: NOW } });
  await sweepSplits(prisma, null, ON, NOW);
}
const owner = { type: "RESTAURANT" as const, id: "r1", name: "Chez Ama", phone: "+22890000001", phoneChangedAt: null };

describe("retrait", () => {
  it("part encore bloquée : pas de retrait", async () => {
    const o = await foodOrder("o1", { subtotal: 5000, deliveryFee: 500, commission: 250 });
    await pay(o);
    const { provider } = fakeTransfer();
    await expect(startPayout(prisma, provider, null, PAYOUT, owner, { amount: 1000, requestedBy: "Gérant" }, NOW)).rejects.toThrow(/insuffisant/);
  });

  it("envoyé : débité une fois", async () => {
    await releasedShare();
    const { provider, state } = fakeTransfer("SENT");
    const p = await startPayout(prisma, provider, null, PAYOUT, owner, { amount: 4000, requestedBy: "Gérant" }, NOW);
    expect(p.status).toBe("SENT");
    expect(state.sent).toEqual([4000]);
    expect((await resto()).balance).toBe(750);
  });

  it("refus net de l'opérateur : solde recrédité", async () => {
    await releasedShare();
    const { provider } = fakeTransfer(Object.assign(new ProviderError("Numéro inconnu"), { definite: true }));
    await expect(startPayout(prisma, provider, null, PAYOUT, owner, { amount: 4000, requestedBy: "Gérant" }, NOW)).rejects.toThrow(/recrédité/);
    expect((await resto()).balance).toBe(4750);
    await sweepPayouts(prisma, provider, null, NOW);
    expect(await prisma.walletEntry.count({ where: { kind: "PAYOUT_BACK" } })).toBe(1);
  });

  it("coupure : état inconnu, rien de recrédité, pas de second retrait ; le directeur tranche", async () => {
    await releasedShare();
    const { provider } = fakeTransfer(new Error("timeout"));
    await expect(startPayout(prisma, provider, null, PAYOUT, owner, { amount: 4000, requestedBy: "Gérant" }, NOW)).rejects.toThrow(/vérification/);
    expect((await resto()).balance).toBe(750);
    await expect(startPayout(prisma, fakeTransfer().provider, null, PAYOUT, owner, { amount: 500 + 500, requestedBy: "Gérant" }, NOW)).rejects.toThrow(/déjà en cours/);
    const p = await prisma.walletPayout.findFirstOrThrow();
    await resolvePayout(prisma, p.id, false, "Directeur", "pas sur le relevé SEMOA", NOW);
    expect((await resto()).balance).toBe(4750);
  });

  it("numéro de retrait changé depuis moins de 24 h : refusé (date posée par la base)", async () => {
    await releasedShare();
    await prisma.restaurant.update({ where: { id: "r1" }, data: { payoutPhone: "+22899000000" } });
    const r = await prisma.restaurant.findUniqueOrThrow({ where: { id: "r1" } });
    expect(r.payoutPhoneChangedAt).not.toBeNull();
    const changed = { ...owner, phone: r.payoutPhone, phoneChangedAt: r.payoutPhoneChangedAt };
    await expect(startPayout(prisma, fakeTransfer().provider, null, PAYOUT, changed, { amount: 1000, requestedBy: "Gérant" }, new Date())).rejects.toThrow(/24|h \(sécurité\)/);
  });

  it("plafond de retraits par jour", async () => {
    await releasedShare();
    const { provider } = fakeTransfer("SENT");
    for (let i = 0; i < 3; i++) await startPayout(prisma, provider, null, PAYOUT, owner, { amount: 1000, requestedBy: "Gérant" }, NOW);
    await expect(startPayout(prisma, provider, null, PAYOUT, owner, { amount: 1000, requestedBy: "Gérant" }, NOW)).rejects.toThrow(/par jour/);
  });
});

describe("routes « Retirer »", () => {
  function app(locals: Record<string, unknown>, access = restaurantWalletAccess(prisma), provider = fakeTransfer("SENT").provider) {
    const a = express();
    a.use(express.json());
    a.use((_req, res, next) => {
      Object.assign(res.locals, locals);
      next();
    });
    a.use(proWalletRouter(prisma, { notifier: { staff: async () => {} } as never, provider }, access));
    return a;
  }

  it("membre de l'équipe du restaurant : refusé ; gérant avec mauvais code : refusé", async () => {
    await releasedShare();
    await request(app({ restaurantId: "r1", restaurantMemberId: "m1" })).post("/wallet/payouts").send({ amount: 1000, secret: "4826" }).expect(403);
    await request(app({ restaurantId: "r1" })).post("/wallet/payouts").send({ amount: 1000, secret: "1111" }).expect(400);
    expect((await resto()).balance).toBe(4750);
    await request(app({ restaurantId: "r1" })).post("/wallet/payouts").send({ amount: 1000, secret: "4826" }).expect(201);
    expect((await resto()).balance).toBe(3750);
  });

  it("livreur avec des espèces non remises : refusé", async () => {
    await prisma.driver.create({ data: { id: "d1", name: "Kofi", phone: "+22891000000", pinHash: await hashPin("4826") } });
    const w = await walletOf(prisma, "DRIVER", "d1");
    await prisma.walletEntry.create({ data: { walletId: w.id, kind: "EARNING", amount: 5000, key: "gain-1" } });
    await prisma.order.create({ data: { id: "cash1", code: "ZD-CASH1", zoneId: "z1", driverId: "d1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 500, total: 2500, status: "DELIVERED", deliveredAt: NOW } });
    const res = await request(app({ driverId: "d1" }, driverWalletAccess(prisma))).post("/wallet/payouts").send({ amount: 1000, secret: "4826" }).expect(409);
    expect(res.body.error).toMatch(/espèces/);
  });
});

describe("gains des livreurs indépendants", () => {
  const SINCE = { walletSplitEnabled: true, walletSplitSince: new Date("2026-12-20T00:00:00Z") };
  async function delivered(id: string, driverId: string, earning: number, at = NOW) {
    await prisma.order.create({ data: { id, code: `ZD-${id}`, zoneId: "z1", driverId, customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "MOBILE_MONEY", subtotal: 2000, deliveryFee: 1000, total: 3000, status: "DELIVERED", deliveredAt: at, driverEarning: earning } });
  }

  it("crédités une fois à la livraison, primes ajoutées ensuite ; rien pour un salarié ni avant l'ouverture", async () => {
    await prisma.driver.create({ data: { id: "d1", name: "Kofi", phone: "+22891000000" } });
    await prisma.driver.create({ data: { id: "d2", name: "Yao", phone: "+22891000001", employment: "STAFF" } });
    await delivered("a", "d1", 700);
    await delivered("b", "d2", 700);
    await delivered("old", "d1", 700, new Date("2026-12-19T10:00:00Z"));
    for (let i = 0; i < 3; i++) await sweepEarnings(prisma, SINCE, NOW);
    expect((await walletOf(prisma, "DRIVER", "d1")).balance).toBe(700);
    expect((await walletOf(prisma, "DRIVER", "d2")).balance).toBe(0);
    await prisma.order.update({ where: { id: "a" }, data: { driverEarning: 900 } });
    await sweepEarnings(prisma, SINCE, NOW);
    expect((await walletOf(prisma, "DRIVER", "d1")).balance).toBe(900);
  });

  it("réglage coupé : rien", async () => {
    await prisma.driver.create({ data: { id: "d1", name: "Kofi", phone: "+22891000000" } });
    await delivered("a", "d1", 700);
    expect(await sweepEarnings(prisma, { walletSplitEnabled: false, walletSplitSince: SINCE.walletSplitSince }, NOW)).toBe(0);
  });
});
