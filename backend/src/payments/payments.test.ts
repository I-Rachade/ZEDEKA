import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { fedapayProvider, signFedapay } from "./fedapay.js";
import { type CollectStatus, type PaymentProvider, ProviderError, type TransferStatus } from "./provider.js";
import { applyCollect, PAYMENT_WINDOW_MS, startPayment, startTransfer, sweepPayments } from "./service.js";

type Row = Record<string, unknown> & { id: string };

// Faux Prisma : tables en mémoire et filtres utilisés par src/payments.
function match(row: Row, where: Record<string, unknown> = {}, db?: Db): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (k === "mobilePayments") {
      const none = (cond as { none: { status: { in: string[] } } }).none;
      return !db!.mobilePayment.some((p) => p.orderId === row.id && none.status.in.includes(String(p.status)));
    }
    const v = row[k];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; notIn?: unknown[]; not?: unknown; lt?: Date };
      if (c.in) return c.in.includes(v);
      if (c.notIn) return !c.notIn.includes(v);
      if ("not" in c) return v !== c.not;
      if (c.lt) return (v as Date) < c.lt;
    }
    return v === cond;
  });
}
type Db = Record<"order" | "mobilePayment" | "mobileTransfer" | "restaurantSettlement" | "settings", Row[]>;

function fakePrisma(db: Db) {
  let n = 0;
  const table = (name: keyof Db) => ({
    findUnique: async ({ where, include }: { where: Row; include?: Record<string, unknown> }) => {
      const row = db[name].find((r) => r.id === where.id || (where.code && r.code === where.code));
      if (!row) return null;
      const out: Row = { ...row };
      if (include?.order) out.order = db.order.find((o) => o.id === row.orderId);
      if (include?.restaurant) out.restaurant = { name: "Chez Ama", payoutPhone: row.payoutPhoneOfRestaurant ?? null };
      return out;
    },
    findUniqueOrThrow: async ({ where }: { where: Row }) => db[name].find((r) => r.id === where.id),
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      [...db[name]].filter((r) => match(r, where, db)).sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime())[0] ?? null,
    findMany: async ({ where, take }: { where?: Record<string, unknown>; take?: number } = {}) => db[name].filter((r) => match(r, where, db)).slice(0, take ?? 100),
    count: async ({ where }: { where: Record<string, unknown> }) => db[name].filter((r) => match(r, where, db)).length,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { status: "PENDING", ...data, id: `${name}${++n}`, createdAt: new Date(Date.now() + n), updatedAt: new Date() } as Row;
      db[name].push(row);
      return row;
    },
    update: async ({ where, data }: { where: Row; data: Record<string, unknown> }) => Object.assign(db[name].find((r) => r.id === where.id)!, data),
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const rows = db[name].filter((r) => match(r, where, db));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
  });
  return {
    order: table("order"),
    mobilePayment: table("mobilePayment"),
    mobileTransfer: table("mobileTransfer"),
    restaurantSettlement: table("restaurantSettlement"),
    settings: { findUnique: async () => db.settings[0], upsert: async () => db.settings[0], findFirst: async () => db.settings[0] },
    customer: { findUnique: async () => null },
  } as unknown as PrismaClient;
}

function fakeProvider(state: { collect: CollectStatus; transfer: TransferStatus; fail?: boolean }) {
  const sent: string[] = [];
  const p: PaymentProvider = {
    name: "fedapay",
    live: false,
    collect: async (i) => {
      if (state.fail) throw new ProviderError("Réseau indisponible");
      sent.push(`${i.network}:${i.phone}:${i.amount}`);
      return { providerRef: `T${sent.length}`, status: "PENDING" };
    },
    collectStatus: async () => state.collect,
    transfer: async (i) => {
      sent.push(`payout:${i.phone}:${i.amount}`);
      return { providerRef: `P${sent.length}`, status: "PENDING" };
    },
    transferStatus: async (ref) => ({ providerRef: ref, status: state.transfer }),
    parseWebhook: fedapayProvider({ secretKey: "k", webhookSecret: "wh", live: false }).parseWebhook,
  };
  return { p, sent };
}

const order = (over: Partial<Row> = {}): Row => ({
  id: "o1", code: "ZD-AAAA", total: 4500, status: "PENDING", paymentMethod: "MOBILE_MONEY", paymentStatus: "UNPAID", customerName: "Ama", customerPhone: "+22890112233",
  customerId: null, receiptKeyHash: null, restaurantId: "r1", createdAt: new Date(), ...over,
});
const emptyDb = (): Db => ({ order: [], mobilePayment: [], mobileTransfer: [], restaurantSettlement: [], settings: [{ id: "default", mobileMoneyEnabled: true }] });

describe("paiement d'une commande", () => {
  it("demande envoyée, puis payée à la confirmation", async () => {
    const db = emptyDb();
    db.order.push(order());
    const prisma = fakePrisma(db);
    const state = { collect: "PENDING" as CollectStatus, transfer: "PENDING" as TransferStatus };
    const { p, sent } = fakeProvider(state);
    const pay = await startPayment(prisma, p, db.order[0] as never, { phone: "+22890112233", network: "MIXX" });
    expect(sent).toEqual(["MIXX:+22890112233:4500"]);
    expect(pay.status).toBe("PENDING");
    await applyCollect(prisma, null, pay.id, "APPROVED");
    expect(db.order[0]).toMatchObject({ paymentStatus: "PAID", paymentMethod: "MOBILE_MONEY" });
    await expect(startPayment(prisma, p, db.order[0] as never, { phone: "+22890112233", network: "MIXX" })).rejects.toThrow("déjà payée");
  });

  it("pas de deuxième demande dans la minute ; refus et commande en espèces refusés", async () => {
    const db = emptyDb();
    db.order.push(order(), order({ id: "o2", code: "ZD-BBBB", paymentMethod: "CASH" }));
    const prisma = fakePrisma(db);
    const { p } = fakeProvider({ collect: "PENDING", transfer: "PENDING" });
    await startPayment(prisma, p, db.order[0] as never, { phone: "+22890112233", network: "MIXX" });
    await expect(startPayment(prisma, p, db.order[0] as never, { phone: "+22890112233", network: "MIXX" })).rejects.toThrow("déjà envoyée");
    await expect(startPayment(prisma, p, db.order[1] as never, { phone: "+22890112233", network: "MIXX" })).rejects.toThrow("espèces");
  });

  it("fournisseur injoignable : paiement noté refusé, message clair", async () => {
    const db = emptyDb();
    db.order.push(order());
    const { p } = fakeProvider({ collect: "PENDING", transfer: "PENDING", fail: true });
    await expect(startPayment(fakePrisma(db), p, db.order[0] as never, { phone: "+22890112233", network: "MIXX" })).rejects.toThrow("espèces à la livraison");
    expect(db.mobilePayment[0]).toMatchObject({ status: "DECLINED", failure: "Réseau indisponible" });
  });

  it("montant confirmé inférieur au total : la commande n'est pas payée", async () => {
    const db = emptyDb();
    db.order.push(order());
    db.mobilePayment.push({ id: "p1", orderId: "o1", status: "PENDING", amount: 3000, network: "MIXX", createdAt: new Date() });
    await applyCollect(fakePrisma(db), null, "p1", "APPROVED");
    expect(db.order[0].paymentStatus).toBe("UNPAID");
  });

  it("15 min sans paiement : demande expirée et commande en espèces ; une commande payée ne bouge pas", async () => {
    const db = emptyDb();
    const old = new Date(Date.now() - PAYMENT_WINDOW_MS - 60_000);
    db.order.push(order({ createdAt: old }), order({ id: "o2", code: "ZD-BBBB", createdAt: old, paymentStatus: "PAID" }), order({ id: "o3", code: "ZD-CCCC" }));
    db.mobilePayment.push({ id: "p1", orderId: "o1", provider: "fedapay", providerRef: "T1", status: "PENDING", amount: 4500, network: "MIXX", createdAt: old });
    const { p } = fakeProvider({ collect: "PENDING", transfer: "PENDING" });
    await sweepPayments(fakePrisma(db), p, null);
    expect(db.mobilePayment[0].status).toBe("EXPIRED");
    expect(db.order.map((o) => o.paymentMethod)).toEqual(["CASH", "MOBILE_MONEY", "MOBILE_MONEY"]);
  });
});

describe("versements", () => {
  it("relevé versé : réglé seulement quand le versement est envoyé", async () => {
    const db = emptyDb();
    db.restaurantSettlement.push({ id: "s1", amountDue: 52000, paidAt: null });
    const prisma = fakePrisma(db);
    const state = { collect: "PENDING" as CollectStatus, transfer: "PENDING" as TransferStatus };
    const { p, sent } = fakeProvider(state);
    await startTransfer(prisma, p, { kind: "RESTAURANT", settlementId: "s1", phone: "+22890112233", name: "Chez Ama", amount: 52000, network: "MIXX", createdBy: "Rachade" });
    expect(sent).toEqual(["payout:+22890112233:52000"]);
    expect(db.restaurantSettlement[0].paidAt).toBeNull();
    state.transfer = "SENT";
    await sweepPayments(prisma, p, null);
    expect(db.mobileTransfer[0].status).toBe("SENT");
    expect(db.restaurantSettlement[0]).toMatchObject({ payoutMethod: "MOBILE_MONEY", payoutPhone: "+22890112233", payoutRef: "FEDAPAY-P1", paidBy: "Rachade" });
    expect(db.restaurantSettlement[0].paidAt).toBeInstanceOf(Date);
  });
});

describe("routes", () => {
  it("le client paie depuis le suivi ; la notification signée marque la commande payée", async () => {
    const db = emptyDb();
    db.order.push(order());
    const prisma = fakePrisma(db);
    const state = { collect: "PENDING" as CollectStatus, transfer: "PENDING" as TransferStatus };
    const { p } = fakeProvider(state);
    const app = createApp(prisma, { frontendOrigin: "https://zedeka.example", zedekaWhatsapp: "", payments: p });

    expect((await request(app).get("/api/payments/options").expect(200)).body).toMatchObject({ enabled: true, test: true });
    await request(app).post("/api/orders/ZD-AAAA/pay").send({ phone: "123", network: "MIXX" }).expect(400);
    const r = await request(app).post("/api/orders/ZD-AAAA/pay").send({ phone: "90 11 22 33", network: "MIXX" }).expect(201);
    expect(r.body).toMatchObject({ status: "PENDING", phone: "+22890112233", amount: 4500 });

    const body = JSON.stringify({ name: "transaction.approved", entity: { id: "T1" } });
    await request(app).post("/api/payments/webhook/fedapay").set("content-type", "application/json").set("x-fedapay-signature", "t=1,s=faux").send(body).expect(400);
    state.collect = "APPROVED";
    await request(app)
      .post("/api/payments/webhook/fedapay")
      .set("content-type", "application/json")
      .set("x-fedapay-signature", signFedapay(body, "wh", Math.floor(Date.now() / 1000)))
      .send(body)
      .expect(200);
    expect(db.order[0].paymentStatus).toBe("PAID");
    const status = await request(app).get("/api/orders/ZD-AAAA/payment").expect(200);
    expect(status.body).toMatchObject({ paid: true, last: { status: "APPROVED" } });
  });

  it("réglage coupé : rien n'est proposé", async () => {
    const db = emptyDb();
    db.settings[0].mobileMoneyEnabled = false;
    db.order.push(order());
    const { p } = fakeProvider({ collect: "PENDING", transfer: "PENDING" });
    const app = createApp(fakePrisma(db), { frontendOrigin: "https://zedeka.example", zedekaWhatsapp: "", payments: p });
    expect((await request(app).get("/api/payments/options").expect(200)).body.enabled).toBe(false);
    await request(app).post("/api/orders/ZD-AAAA/pay").send({ phone: "90112233", network: "MIXX" }).expect(400);
  });
});
