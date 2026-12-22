import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import type { CollectStatus, PaymentProvider } from "./payments/provider.js";
import { realDb } from "./testing/realDb.js";
import { reconcileWallets, walletOf, WalletError } from "./wallet.js";
import { applyTopup, payOrderFromWallet, startTopup, sweepCustomerWallets, WALLET_PROVIDER } from "./walletCustomer.js";

// Solde client sur une vraie base SQLite avec toutes les migrations (déclencheurs compris). PORTEFEUILLE.md §6, §7, §9.
const NOW = new Date("2026-12-22T12:00:00Z");
const SETTINGS = { walletEnabled: true, walletTopupMin: 500, walletTopupMax: 50000, walletMaxBalance: 100000, walletDailyTopupMax: 100000, walletDailyTopupCount: 5 };

function fakeProvider(status: CollectStatus = "PENDING") {
  const state = { status, collected: [] as { reference: string; amount: number }[], next: 1 };
  const provider = {
    name: "fedapay",
    live: false,
    collect: async (i: { reference: string; amount: number }) => {
      state.collected.push(i);
      return { providerRef: `P${state.next++}`, status: "PENDING" as const };
    },
    collectStatus: async () => state.status,
  } as unknown as PaymentProvider;
  return { provider, state };
}

let prisma: PrismaClient;
const customer = { id: "c1", name: "Ama Mensah" };

async function order(id: string, total: number, extra: Record<string, unknown> = {}) {
  return prisma.order.create({
    data: { id, code: `ZD-${id}`, zoneId: "z1", customerId: "c1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "MOBILE_MONEY", subtotal: total, deliveryFee: 0, total, ...extra },
  });
}

async function fund(amount: number) {
  const w = await walletOf(prisma, "CUSTOMER", "c1");
  await prisma.walletEntry.create({ data: { walletId: w.id, kind: "TOPUP", amount, key: `seed-${amount}-${Math.random()}` } });
  return w;
}
const balance = async () => (await walletOf(prisma, "CUSTOMER", "c1")).balance;

beforeEach(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.customer.create({ data: { id: "c1", phone: "+22890112233", name: "Ama Mensah" } });
});

describe("recharge du solde", () => {
  const input = { amount: 5000, phone: "+22890112233", network: "MIXX" as const };

  it("crédit seulement après confirmation du fournisseur, une seule fois même avec 3 notifications", async () => {
    const { provider } = fakeProvider();
    const t = await startTopup(prisma, provider, SETTINGS, customer, input, NOW);
    expect(t.status).toBe("PENDING");
    expect(await balance()).toBe(0);
    for (let i = 0; i < 3; i++) await applyTopup(prisma, null, t.id, "APPROVED", NOW);
    expect(await balance()).toBe(5000);
    expect(await prisma.walletEntry.count({ where: { kind: "TOPUP" } })).toBe(1);
  });

  it("refusée ou sans validation en 15 min : rien n'est crédité", async () => {
    const { provider, state } = fakeProvider();
    const t = await startTopup(prisma, provider, SETTINGS, customer, input, NOW);
    await applyTopup(prisma, null, t.id, "DECLINED", NOW);
    expect(await balance()).toBe(0);
    const t2 = await startTopup(prisma, provider, SETTINGS, customer, input, NOW);
    state.status = "PENDING";
    await sweepCustomerWallets(prisma, provider, null, new Date(NOW.getTime() + 16 * 60_000));
    expect((await prisma.walletTopup.findUnique({ where: { id: t2.id } }))?.status).toBe("EXPIRED");
    expect(await balance()).toBe(0);
  });

  it("le rattrapage crédite une recharge confirmée chez le fournisseur", async () => {
    const { provider, state } = fakeProvider();
    await startTopup(prisma, provider, SETTINGS, customer, input, NOW);
    state.status = "APPROVED";
    await sweepCustomerWallets(prisma, provider, null, new Date(NOW.getTime() + 60_000));
    expect(await balance()).toBe(5000);
  });

  it("plafonds : montant, recharge en attente, nombre et total du jour, solde maximum", async () => {
    const { provider } = fakeProvider();
    await expect(startTopup(prisma, provider, SETTINGS, customer, { ...input, amount: 400 }, NOW)).rejects.toThrow(/Recharge entre/);
    await expect(startTopup(prisma, provider, SETTINGS, customer, { ...input, amount: 60000 }, NOW)).rejects.toThrow(/Recharge entre/);
    await expect(startTopup(prisma, provider, SETTINGS, customer, { ...input, amount: 1500.5 }, NOW)).rejects.toThrow(/Recharge entre/);
    await startTopup(prisma, provider, SETTINGS, customer, input, NOW);
    await expect(startTopup(prisma, provider, SETTINGS, customer, input, NOW)).rejects.toThrow(/attend déjà/);
    await fund(96000);
    const later = new Date(NOW.getTime() + 20 * 60_000);
    await expect(startTopup(prisma, provider, { ...SETTINGS, walletDailyTopupCount: 1 }, customer, input, later)).rejects.toThrow(/par jour au plus/);
    await expect(startTopup(prisma, provider, SETTINGS, customer, input, later)).rejects.toThrow(/Solde limité/);
  });

  it("solde gelé ou module coupé : pas de recharge", async () => {
    const { provider } = fakeProvider();
    await expect(startTopup(prisma, provider, { ...SETTINGS, walletEnabled: false }, customer, input, NOW)).rejects.toThrow(/pas encore disponible/);
    const w = await walletOf(prisma, "CUSTOMER", "c1");
    await prisma.wallet.update({ where: { id: w.id }, data: { frozenAt: NOW, frozenReason: "Contrôle" } });
    await expect(startTopup(prisma, provider, SETTINGS, customer, input, NOW)).rejects.toThrow(/bloqué/);
  });
});

describe("payer une commande avec le solde", () => {
  it("débit du total, commande payée, livreur n'encaisse rien ; un seul débit même en double clic", async () => {
    await fund(10000);
    const o = await order("o1", 4500);
    await payOrderFromWallet(prisma, null, SETTINGS, "c1", o, NOW);
    await expect(payOrderFromWallet(prisma, null, SETTINGS, "c1", o, NOW)).resolves.toBeTruthy();
    expect(await balance()).toBe(5500);
    expect(await prisma.order.findUnique({ where: { id: "o1" } })).toMatchObject({ paymentStatus: "PAID", paymentMethod: "MOBILE_MONEY" });
    expect(await prisma.mobilePayment.count({ where: { orderId: "o1", provider: WALLET_PROVIDER, status: "APPROVED" } })).toBe(1);
  });

  it("tout ou rien : solde insuffisant, rien n'est débité", async () => {
    await fund(2000);
    const o = await order("o1", 4500);
    await expect(payOrderFromWallet(prisma, null, SETTINGS, "c1", o, NOW)).rejects.toThrow(/Solde insuffisant/);
    expect(await balance()).toBe(2000);
  });

  it("deux commandes payées en même temps avec un solde pour une seule : une seule passe", async () => {
    await fund(5000);
    const [a, b] = [await order("o1", 4000), await order("o2", 4000)];
    const results = await Promise.allSettled([payOrderFromWallet(prisma, null, SETTINGS, "c1", a, NOW), payOrderFromWallet(prisma, null, SETTINGS, "c1", b, NOW)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await balance()).toBe(1000);
  });

  it("commande d'un autre compte, annulée, livrée ou déjà payée : refusé", async () => {
    await fund(10000);
    await expect(payOrderFromWallet(prisma, null, SETTINGS, "c2", await order("o1", 1000), NOW)).rejects.toThrow(/compte qui a commandé/);
    await expect(payOrderFromWallet(prisma, null, SETTINGS, "c1", await order("o2", 1000, { status: "CANCELLED" }), NOW)).rejects.toThrow(/annulée/);
    await expect(payOrderFromWallet(prisma, null, SETTINGS, "c1", await order("o3", 1000, { status: "DELIVERED" }), NOW)).rejects.toThrow(/livrée/);
    await expect(payOrderFromWallet(prisma, null, SETTINGS, "c1", await order("o4", 1000, { paymentStatus: "PAID" }), NOW)).rejects.toThrow(/déjà payée/);
    expect(await balance()).toBe(10000);
  });

  it("commande annulée après paiement : remboursée sur le solde une seule fois", async () => {
    await fund(10000);
    const o = await order("o1", 4500);
    await payOrderFromWallet(prisma, null, SETTINGS, "c1", o, NOW);
    await prisma.order.update({ where: { id: "o1" }, data: { status: "CANCELLED" } });
    await sweepCustomerWallets(prisma, null, null, NOW);
    await sweepCustomerWallets(prisma, null, null, NOW);
    expect(await balance()).toBe(10000);
    expect(await prisma.walletEntry.count({ where: { kind: "REFUND", orderId: "o1" } })).toBe(1);
  });

  it("plat retiré par le restaurant : le montant revient sur le solde et la ligne « À rembourser » est réglée", async () => {
    await fund(10000);
    const o = await order("o1", 4500);
    await payOrderFromWallet(prisma, null, SETTINGS, "c1", o, NOW);
    await prisma.orderRefund.create({ data: { orderId: "o1", amount: 1500, reason: "Plat manquant", dueAt: NOW } });
    await sweepCustomerWallets(prisma, null, null, NOW);
    await sweepCustomerWallets(prisma, null, null, NOW);
    expect(await balance()).toBe(7000);
    expect((await prisma.orderRefund.findUnique({ where: { orderId: "o1" } }))?.refundRef).toBe("SOLDE-ZEDEKA");
    // Puis annulée : seul le reste (3 000 F) est rendu.
    await prisma.order.update({ where: { id: "o1" }, data: { status: "CANCELLED" } });
    await sweepCustomerWallets(prisma, null, null, NOW);
    expect(await balance()).toBe(10000);
  });

  it("le client n'a jamais de retrait : la base refuse même un appel direct", async () => {
    const w = await fund(5000);
    await expect(prisma.walletEntry.create({ data: { walletId: w.id, kind: "PAYOUT", amount: -1000, key: "x" } })).rejects.toMatchObject({ meta: { driverAdapterError: { cause: { originalMessage: "WALLET_KIND" } } } });
  });
});

describe("rapprochement", () => {
  it("solde égal à son journal : rien ; écart : solde gelé", async () => {
    const w = await fund(5000);
    expect((await reconcileWallets(prisma, null, NOW)).mismatched).toEqual([]);
    // Écriture directe hors journal (bogue ou intrusion) : repérée et gelée.
    await prisma.$executeRawUnsafe(`UPDATE "Wallet" SET "balance" = 9000 WHERE "id" = '${w.id}'`);
    expect((await reconcileWallets(prisma, null, NOW)).mismatched).toEqual([w.id]);
    expect((await prisma.wallet.findUnique({ where: { id: w.id } }))?.frozenReason).toBe("Écart de calcul");
    await expect(payOrderFromWallet(prisma, null, SETTINGS, "c1", await order("o1", 1000), NOW)).rejects.toBeInstanceOf(WalletError);
  });
});

describe("refus de la base traduits", () => {
  it("débit au-delà du solde écrit directement par postEntry : WalletError claire, rien d'écrit", async () => {
    const { postEntry } = await import("./wallet.js");
    const w = await fund(1000);
    await expect(postEntry(prisma, { walletId: w.id, kind: "PAYMENT", amount: -5000, key: "PAY:x" })).rejects.toMatchObject({ code: "WALLET_INSUFFICIENT", status: 409 });
    await expect(postEntry(prisma, { walletId: w.id, kind: "PAYOUT", amount: -500, key: "PAYOUT:x" })).rejects.toMatchObject({ code: "WALLET_KIND" });
    expect(await balance()).toBe(1000);
  });
});
