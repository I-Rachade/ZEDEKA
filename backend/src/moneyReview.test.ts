import bcrypt from "bcryptjs";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { createCounterOrder } from "./counter.js";
import { afterCancelled } from "./orderFlow.js";
import type { CollectStatus, PaymentProvider } from "./payments/provider.js";
import { applyCollect, PaymentRuleError, RETRY_AFTER_MS, startPayment } from "./payments/service.js";
import { checkPinAttempt, PIN_HARD_LOCK, PIN_CLEAR, type PinTable, waitText } from "./pin.js";
import { tryPartnerCode } from "./routes/partnerApi.js";
import { merchantWalletAccess } from "./routes/walletPro.js";
import { realDb } from "./testing/realDb.js";
import { attachClaims, claimSlot, CLAIM_STALE_MS, dropClaims } from "./usageClaim.js";
import { ClientKeyTakenError, createOrderOnceByKey, createOrderWithCode } from "./util.js";
import { WALLET_PROVIDER } from "./wallet.js";

// Revue du 24 décembre 2026 : l'argent, avant l'ouverture du mobile money. Vraie base SQLite avec toutes les
// migrations (index uniques compris), pour que les gardes « une seule fois » soient celles de la base.

let prisma: PrismaClient;

function provider(collect: CollectStatus = "PENDING") {
  const sent: string[] = [];
  const p = {
    name: "fedapay",
    live: false,
    collect: async (i: { reference: string }) => {
      sent.push(i.reference);
      return { providerRef: `T${sent.length}`, status: "PENDING" as const };
    },
    collectStatus: async () => collect,
  } as unknown as PaymentProvider;
  return { p, sent };
}

async function order(id: string, extra: Record<string, unknown> = {}) {
  return prisma.order.create({
    data: { id, code: `ZD-${id}`, zoneId: "z1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "MOBILE_MONEY", subtotal: 4500, deliveryFee: 0, total: 4500, ...extra },
  });
}
const pay = (id: string, orderId: string, extra: Record<string, unknown> = {}) =>
  prisma.mobilePayment.create({ data: { id, orderId, provider: "fedapay", providerRef: `R-${id}`, network: "MIXX", phone: "+22890112233", amount: 4500, ...extra } });
const refund = (orderId: string) => prisma.orderRefund.findUnique({ where: { orderId } });

beforeEach(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.customer.create({ data: { id: "c1", phone: "+22890112233", name: "Ama Mensah" } });
});

describe("paiement validé : passage atomique, payé deux fois (constat 4)", () => {
  it("notification et vérification en même temps : un seul remboursement noté pour une commande annulée", async () => {
    await order("o1", { status: "CANCELLED" });
    await pay("p1", "o1");
    await Promise.all([applyCollect(prisma, null, "p1", "APPROVED"), applyCollect(prisma, null, "p1", "APPROVED"), applyCollect(prisma, null, "p1", "APPROVED")]);
    expect(await refund("o1")).toMatchObject({ amount: 4500, reason: "Commande annulée mais payée en mobile money" });
  });

  it("seconde demande validée après la première : la commande reste payée une fois, le reste est à rembourser", async () => {
    await order("o1");
    await pay("p1", "o1", { status: "EXPIRED" });
    await pay("p2", "o1");
    await applyCollect(prisma, null, "p2", "APPROVED");
    // La première demande, remplacée, est validée quand même sur le téléphone.
    await applyCollect(prisma, null, "p1", "APPROVED");
    expect(await prisma.order.findUnique({ where: { id: "o1" } })).toMatchObject({ paymentStatus: "PAID", paymentMethod: "MOBILE_MONEY" });
    expect(await refund("o1")).toMatchObject({ amount: 4500, reason: "Payée deux fois" });
  });

  it("espèces déjà remises au livreur : la commande reste en espèces, le paiement mobile est à rembourser", async () => {
    await order("o1", { paymentMethod: "CASH", status: "DELIVERED", cashCollected: 4500 });
    await pay("p1", "o1");
    const notifier = { staff: vi.fn(async () => 1) };
    await applyCollect(prisma, notifier as never, "p1", "APPROVED");
    expect(await prisma.order.findUnique({ where: { id: "o1" } })).toMatchObject({ paymentStatus: "UNPAID", paymentMethod: "CASH" });
    expect(await refund("o1")).toMatchObject({ amount: 4500, reason: "Payée deux fois" });
    expect(notifier.staff).toHaveBeenCalledWith("FINANCE", expect.objectContaining({ title: "À rembourser : ZD-o1" }));
  });
});

describe("une seule demande en attente par commande (constat 4)", () => {
  const order0 = { id: "o1", code: "ZD-o1", total: 4500, status: "PENDING", paymentMethod: "MOBILE_MONEY", paymentStatus: "UNPAID", customerName: "Ama" };

  it("deux demandes en même temps : une seule part sur le téléphone", async () => {
    await order("o1");
    const { p, sent } = provider();
    const results = await Promise.allSettled([0, 1, 2].map(() => startPayment(prisma, p, order0, { phone: "+22890112233", network: "MIXX" })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(PaymentRuleError);
    expect(refused.reason.status).toBe(429);
    expect(sent).toHaveLength(1);
    expect(await prisma.mobilePayment.count({ where: { orderId: "o1", status: "PENDING" } })).toBe(1);
  });

  it("la base refuse une seconde demande en attente ; une nouvelle demande expire l'ancienne", async () => {
    await order("o1");
    await pay("p1", "o1");
    await expect(pay("p2", "o1")).rejects.toMatchObject({ code: "P2002" });
    const { p } = provider();
    const later = new Date(Date.now() + RETRY_AFTER_MS + 1000);
    await startPayment(prisma, p, order0, { phone: "+22890112233", network: "MIXX" }, later);
    expect(await prisma.mobilePayment.findUnique({ where: { id: "p1" } })).toMatchObject({ status: "EXPIRED", failure: "Remplacée par une nouvelle demande" });
    expect(await prisma.mobilePayment.count({ where: { orderId: "o1", status: "PENDING" } })).toBe(1);
  });
});

describe("commande payée puis annulée : remboursement noté (constat 5)", () => {
  it("annulation d'une commande payée en mobile money : « À rembourser », une seule fois", async () => {
    await order("o1", { paymentStatus: "PAID", status: "CANCELLED" });
    await pay("p1", "o1", { status: "APPROVED", approvedAt: new Date() });
    await afterCancelled(prisma, "o1");
    await afterCancelled(prisma, "o1");
    // La notification du fournisseur rejouée ne note rien de plus.
    await applyCollect(prisma, null, "p1", "APPROVED");
    expect(await refund("o1")).toMatchObject({ amount: 4500, reason: "Commande annulée mais payée en mobile money" });
  });

  it("payée avec le solde Zedeka : rien noté ici (le solde se rend tout seul)", async () => {
    await order("o1", { paymentStatus: "PAID", status: "CANCELLED" });
    await prisma.mobilePayment.create({ data: { orderId: "o1", provider: WALLET_PROVIDER, network: "WALLET", phone: "", amount: 4500, status: "APPROVED" } });
    await afterCancelled(prisma, "o1");
    expect(await refund("o1")).toBeNull();
  });

  it("commande pas annulée : rien noté", async () => {
    await order("o1", { paymentStatus: "PAID" });
    await pay("p1", "o1", { status: "APPROVED" });
    await afterCancelled(prisma, "o1");
    expect(await refund("o1")).toBeNull();
  });
});

describe("PIN : blocage croissant (constat 6)", () => {
  const table = () => prisma.customer as unknown as PinTable;
  const row = () => prisma.customer.findUniqueOrThrow({ where: { id: "c1" } });
  const tryWrong = async (alert?: (n: number) => unknown) => checkPinAttempt(table(), "c1", await row(), async () => false, alert);
  // Le blocage est passé (le temps a coulé).
  const expire = () => prisma.customer.update({ where: { id: "c1" }, data: { pinLockedUntil: new Date(Date.now() - 1000) } });
  const series = async (alert?: (n: number) => unknown) => {
    let last;
    for (let i = 0; i < 5; i++) last = await tryWrong(alert);
    return last;
  };

  it("15 min, puis 1 h, puis 24 h, puis jusqu'au code SMS ; le cumul ne repart pas à zéro entre deux blocages", async () => {
    const alert = vi.fn();
    expect(await series(alert)).toMatchObject({ ok: false, locked: true, minutes: 15, untilCode: false });
    expect((await row()).pinFailTotal).toBe(5);
    await expire();
    expect(await series(alert)).toMatchObject({ locked: true, minutes: 60 });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith(10);
    await expire();
    const day = await series(alert);
    expect(day).toMatchObject({ locked: true, minutes: 1440 });
    expect(waitText(1440)).toBe("24 h");
    await expire();
    expect(await series(alert)).toMatchObject({ locked: true, untilCode: true });
    expect((await row()).pinLockedUntil).toEqual(PIN_HARD_LOCK);
    // Bloqué : même le bon PIN est refusé, sans comparaison.
    const compare = vi.fn(async () => true);
    expect(await checkPinAttempt(table(), "c1", await row(), compare)).toMatchObject({ locked: true, untilCode: true });
    expect(compare).not.toHaveBeenCalled();
    // Code SMS vérifié (remise à zéro), puis bon PIN : tout repart de zéro.
    await prisma.customer.update({ where: { id: "c1" }, data: PIN_CLEAR });
    expect(await checkPinAttempt(table(), "c1", await row(), async () => true)).toEqual({ ok: true });
    expect(await row()).toMatchObject({ pinAttempts: 0, pinFailTotal: 0, pinLockedUntil: null });
  });

  it("connexion réussie : le cumul repart à zéro", async () => {
    for (let i = 0; i < 3; i++) await tryWrong();
    expect(await checkPinAttempt(table(), "c1", await row(), async () => true)).toEqual({ ok: true });
    expect((await row()).pinFailTotal).toBe(0);
  });

  it("essais en rafale : au plus 5 comparaisons", async () => {
    const compare = vi.fn(async () => false);
    const start = await row();
    await Promise.all(Array.from({ length: 20 }, () => checkPinAttempt(table(), "c1", start, compare)));
    expect(compare.mock.calls.length).toBeLessThanOrEqual(5);
    expect((await row()).pinLockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it("route de connexion : SMS au client après 10 essais faux, message « Code PIN oublié » au blocage final", async () => {
    await prisma.customer.update({ where: { id: "c1" }, data: { pinHash: bcrypt.hashSync("2580", 4) } });
    const sms = vi.fn(async () => {});
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: "s".repeat(64), notifier: { publicKey: "", push: async () => 0, staff: async () => 0, sms } });
    const login = () => request(app).post("/api/customer/pin/login").send({ phone: "90112233", pin: "9137" });
    for (let i = 0; i < 5; i++) await login();
    await expire();
    for (let i = 0; i < 5; i++) await login();
    expect(sms).toHaveBeenCalledWith("+22890112233", expect.stringContaining("10 essais"));
    await prisma.customer.update({ where: { id: "c1" }, data: { pinFailTotal: 19, pinAttempts: 4, pinLockedUntil: null } });
    const last = await login().expect(429);
    expect(last.body.error).toMatch(/Code PIN oublié/);
    expect(last.body.locked).toBe(true);
  });
});

describe("codes promo et livraisons offertes réservés (constat 15)", () => {
  it("deux commandes en même temps : une seule prend la place", async () => {
    const keys = await Promise.all([0, 1, 2, 3].map(() => claimSlot(prisma, "PROMO:p1:c1", 1, 1)));
    expect(keys.filter(Boolean)).toEqual(["PROMO:p1:c1:1"]);
  });

  it("commande annulée : la place est rendue ; commande en cours : elle reste prise", async () => {
    const key = (await claimSlot(prisma, "FREE:REF:c1", 1, 1))!;
    await order("o1", { customerId: "c1" });
    await attachClaims(prisma, [key], "o1");
    expect(await claimSlot(prisma, "FREE:REF:c1", 1, 1)).toBeNull();
    await prisma.order.update({ where: { id: "o1" }, data: { status: "CANCELLED" } });
    await afterCancelled(prisma, "o1");
    expect(await claimSlot(prisma, "FREE:REF:c1", 1, 1)).toBe("FREE:REF:c1:1");
  });

  it("commande jamais créée : place rendue tout de suite, ou reprise après 2 min", async () => {
    const key = (await claimSlot(prisma, "PROMO:p1", 1, 3))!;
    await dropClaims(prisma, [key]);
    expect(await claimSlot(prisma, "PROMO:p1", 1, 3)).toBe("PROMO:p1:1");
    const now = new Date();
    expect(await claimSlot(prisma, "PROMO:p1", 1, 1, now)).toBeNull();
    expect(await claimSlot(prisma, "PROMO:p1", 1, 1, new Date(now.getTime() + CLAIM_STALE_MS + 1000))).toBe("PROMO:p1:1");
  });

  it("route de commande : un code « 1 par client » envoyé deux fois en même temps ne sert qu'une fois", async () => {
    await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000001", address: "Bè", zoneId: "z1" } });
    await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Plats", name: "Riz", price: 2000 } });
    await prisma.promo.create({ data: { code: "BIENVENUE", kind: "AMOUNT", value: 500, perCustomer: 1, payer: "RESTAURANT" } });
    const secret = "s".repeat(64);
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: secret });
    const { issueToken, CUSTOMER_TOKEN_TTL_MS } = await import("./auth.js");
    const token = issueToken(secret, Date.now(), "customer", "c1", CUSTOMER_TOKEN_TTL_MS);
    const body = { acceptTerms: true, restaurantSlug: "chez-ama", fulfillment: "PICKUP", customerName: "Ama", customerPhone: "90112233", paymentMethod: "CASH", promoCode: "BIENVENUE", items: [{ menuItemId: "m1", quantity: 1 }] };
    const results = await Promise.all([0, 1, 2].map(() => request(app).post("/api/orders").set("authorization", `Bearer ${token}`).send(body)));
    // Refus « déjà utilisé » (400) si la première est déjà créée, ou « vient d'être utilisé » (409) si elles se croisent.
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400 || r.status === 409)).toHaveLength(2);
    expect(await prisma.order.count({ where: { promoCode: "BIENVENUE" } })).toBe(1);
  });
});

describe("anti-doublon des écrans de saisie (constat 9)", () => {
  beforeEach(async () => {
    await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000001", address: "Bè", zoneId: "z1" } });
    await prisma.restaurant.create({ data: { id: "r2", slug: "autre", name: "Autre", phone: "+22890000002", address: "Bè", zoneId: "z1" } });
    await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Plats", name: "Riz", price: 2000, stock: 10 } });
  });

  it("caisse : deux appuis avec la même clé, une seule vente et le stock pris une fois", async () => {
    const actor = { role: "CASHIER" as const, memberId: null, name: "Afi" };
    const input = { mode: "SUR_PLACE" as const, customerName: "", paid: false, prepMinutes: 15, clientKey: "k_caisse_0123456789abcdef", items: [{ menuItemId: "m1", quantity: 2 }] };
    const [a, b] = await Promise.all([createCounterOrder(prisma, "r1", actor, input), createCounterOrder(prisma, "r1", actor, input)]);
    expect(a.id).toBe(b.id);
    expect(await prisma.order.count()).toBe(1);
    expect((await prisma.menuItem.findUnique({ where: { id: "m1" } }))?.stock).toBe(8);
  });

  it("clé d'un autre commerce : refusée, rien n'est révélé", async () => {
    const make = (restaurantId: string) => () =>
      createOrderWithCode(prisma, { clientKey: "k_livraison_0123456789", restaurantId, zoneId: "z1", customerName: "Kofi", customerPhone: "+22891000000", address: "Agoè", paymentMethod: "CASH", subtotal: 0, deliveryFee: 500, total: 500 });
    const first = await createOrderOnceByKey(prisma, "k_livraison_0123456789", { restaurantId: "r1" }, make("r1"));
    const again = await createOrderOnceByKey(prisma, "k_livraison_0123456789", { restaurantId: "r1" }, make("r1"));
    expect(again).toEqual({ order: first.order, duplicate: true });
    await expect(createOrderOnceByKey(prisma, "k_livraison_0123456789", { restaurantId: "r2" }, make("r2"))).rejects.toBeInstanceOf(ClientKeyTakenError);
    expect(await prisma.order.count()).toBe(1);
  });
});

describe("codes de remise des partenaires (constat d'audit, modèle tryDeliveryCode)", () => {
  beforeEach(async () => {
    await prisma.apiPartner.create({ data: { id: "p1", name: "Asigame", keyHash: "h", keyPrefix: "zk_", webhookSecret: "w" } });
    await order("o1", { deliveryCode: "4821" });
    await prisma.partnerOrder.create({ data: { id: "l1", partnerId: "p1", orderId: "o1", direction: "OFFER" } });
  });

  it("codes faux envoyés en rafale : jamais plus de 5 comptés, puis bloqué", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => tryPartnerCode(prisma, "l1", "4821", "0000")));
    expect(results.filter((r) => r === "LOCKED").length).toBeGreaterThanOrEqual(7);
    expect((await prisma.partnerOrder.findUnique({ where: { id: "l1" } }))?.codeFails).toBe(5);
    expect(await tryPartnerCode(prisma, "l1", "4821", "4821")).toBe("LOCKED");
  });

  it("bon code : accepté, l'essai n'est pas compté", async () => {
    expect(await tryPartnerCode(prisma, "l1", "4821", "1111")).toBe(1);
    expect(await tryPartnerCode(prisma, "l1", "4821", "4821")).toBe("OK");
    expect((await prisma.partnerOrder.findUnique({ where: { id: "l1" } }))?.codeFails).toBe(1);
  });
});

describe("marchand suspendu (constat faible)", () => {
  it("retrait refusé ; boutique active : accepté", async () => {
    await prisma.merchant.create({ data: { id: "mc1", customerId: "c1", shopName: "Mode Ama", phone: "+22890112233", pickupAddress: "Bè", active: false } });
    const access = merchantWalletAccess(prisma);
    const owner = { type: "MERCHANT" as const, id: "mc1", name: "Mode Ama", phone: "+22890112233", phoneChangedAt: null };
    await expect(access.beforePayout!(owner)).rejects.toMatchObject({ status: 403, message: expect.stringContaining("suspendue") });
    await prisma.merchant.update({ where: { id: "mc1" }, data: { active: true } });
    await expect(access.beforePayout!(owner)).resolves.toBeUndefined();
  });
});

describe("jeton du directeur révocable (constat faible)", () => {
  it("« déconnecter partout » : l'ancien jeton est refusé, le nouveau passe", async () => {
    const STRONG = { adminPassword: "un-mot-de-passe-solide", adminSecret: "a".repeat(64) };
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", ...STRONG });
    const login = await request(app).post("/api/admin/login").send({ password: STRONG.adminPassword }).expect(200);
    const old = { authorization: `Bearer ${login.body.token}` };
    await request(app).get("/api/admin/me").set(old).expect(200);
    await new Promise((r) => setTimeout(r, 5));
    const revoked = await request(app).post("/api/admin/security/director-sessions/revoke").set(old).expect(200);
    await request(app).get("/api/admin/me").set(old).expect(401);
    await request(app).get("/api/admin/me").set({ authorization: `Bearer ${revoked.body.token}` }).expect(200);
  });

  it("réservé au directeur", async () => {
    const STRONG = { adminPassword: "un-mot-de-passe-solide", adminSecret: "a".repeat(64) };
    await prisma.teamMember.create({ data: { id: "m1", name: "Koffi", email: "koffi@zedeka.tg", passwordHash: bcrypt.hashSync("dispatch-2026", 4), role: "MANAGER" } });
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", ...STRONG });
    const login = await request(app).post("/api/admin/login").send({ email: "koffi@zedeka.tg", password: "dispatch-2026" }).expect(200);
    await request(app).post("/api/admin/security/director-sessions/revoke").set({ authorization: `Bearer ${login.body.token}` }).expect(403);
    expect(await prisma.adminSecurity.findUnique({ where: { id: 1 } })).toBeNull();
  });
});
