import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { CUSTOMER_TOKEN_TTL_MS, issueToken } from "../auth.js";
import { hashPin } from "../pin.js";
import { realDb } from "../testing/realDb.js";
import { walletOf } from "../wallet.js";
import { walletRouter } from "./wallet.js";

// Routes du solde client (PORTEFEUILLE.md §7, §14) sur une vraie base : connexion obligatoire, PIN à chaque paiement,
// aucune route de retrait.
const SECRET = "test-secret-portefeuille";
let prisma: PrismaClient;
let app: express.Express;
const token = (id = "c1") => `Bearer ${issueToken(SECRET, Date.now(), "customer", id, CUSTOMER_TOKEN_TTL_MS)}`;

beforeEach(async () => {
  prisma = await realDb();
  await prisma.settings.upsert({ where: { id: 1 }, update: { walletEnabled: true }, create: { id: 1, walletEnabled: true } });
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.customer.create({ data: { id: "c1", phone: "+22890112233", name: "Ama", pinHash: await hashPin("4826") } });
  await prisma.customer.create({ data: { id: "c2", phone: "+22890445566", name: "Kofi", pinHash: await hashPin("4826") } });
  const w = await walletOf(prisma, "CUSTOMER", "c1");
  await prisma.walletEntry.create({ data: { walletId: w.id, kind: "TOPUP", amount: 10000, key: "seed" } });
  await prisma.order.create({ data: { id: "o1", code: "ZD-AB12", zoneId: "z1", customerId: "c1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "MOBILE_MONEY", subtotal: 4000, deliveryFee: 500, total: 4500 } });
  app = express();
  app.use(express.json());
  app.use("/api", walletRouter(prisma, { secret: SECRET, notifier: { staff: async () => {} } as never, provider: null }));
});

const balance = async () => (await walletOf(prisma, "CUSTOMER", "c1")).balance;

describe("routes du solde client", () => {
  it("sans connexion : refusé", async () => {
    await request(app).get("/api/wallet").expect(401);
    await request(app).post("/api/orders/ZD-AB12/pay-wallet").send({ pin: "4826" }).expect(401);
  });

  it("lecture : solde et mouvements du compte connecté seulement", async () => {
    const mine = await request(app).get("/api/wallet").set("Authorization", token()).expect(200);
    expect(mine.body).toMatchObject({ balance: 10000, available: 10000, frozen: false });
    const other = await request(app).get("/api/wallet").set("Authorization", token("c2")).expect(200);
    expect(other.body.balance).toBe(0);
  });

  it("paiement : bon PIN, commande payée ; mauvais PIN, rien n'est débité", async () => {
    await request(app).post("/api/orders/ZD-AB12/pay-wallet").set("Authorization", token()).send({ pin: "1111" }).expect(400);
    expect(await balance()).toBe(10000);
    const ok = await request(app).post("/api/orders/ZD-AB12/pay-wallet").set("Authorization", token()).send({ pin: "4826" }).expect(201);
    expect(ok.body).toMatchObject({ paid: true, amount: 4500, balance: 5500 });
  });

  it("5 mauvais PIN : blocage, même le bon PIN est refusé ensuite", async () => {
    for (let i = 0; i < 4; i++) await request(app).post("/api/orders/ZD-AB12/pay-wallet").set("Authorization", token()).send({ pin: "1111" }).expect(400);
    await request(app).post("/api/orders/ZD-AB12/pay-wallet").set("Authorization", token()).send({ pin: "1111" }).expect(429);
    await request(app).post("/api/orders/ZD-AB12/pay-wallet").set("Authorization", token()).send({ pin: "4826" }).expect(429);
    expect(await balance()).toBe(10000);
  });

  it("commande d'un autre client : refusée, même avec son propre PIN", async () => {
    await request(app).post("/api/orders/ZD-AB12/pay-wallet").set("Authorization", token("c2")).send({ pin: "4826" }).expect(403);
  });

  it("aucune route de retrait ou d'envoi pour un client", async () => {
    for (const path of ["/api/wallet/payouts", "/api/wallet/withdraw", "/api/wallet/transfer", "/api/wallet/send"]) {
      await request(app).post(path).set("Authorization", token()).send({ amount: 1000 }).expect(404);
    }
  });
});
