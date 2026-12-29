import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { CUSTOMER_TOKEN_TTL_MS, issueToken } from "./auth.js";
import { realDb } from "./testing/realDb.js";

// Stock complet (choix du 29 décembre 2026) : entrées avec prix d'achat, pertes, inventaire, pour les restaurants,
// boutiques et marchands.
const secret = "s".repeat(64);

describe("stock complet des restaurants et boutiques", () => {
  it("entrée, perte, inventaire, alerte et historique", async () => {
    const prisma = await realDb();
    await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await prisma.restaurant.create({ data: { id: "r1", slug: "boutique", name: "Boutique Ama", phone: "+22890000001", address: "Bè", zoneId: "z1", kind: "SHOP" } });
    await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Pagnes", name: "Pagne wax", price: 8000 } });
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: secret });
    const auth = { authorization: `Bearer ${issueToken(secret, Date.now(), "restaurant", "r1")}` };

    // Module éteint par défaut : l'équipe l'allume dans le backoffice.
    expect((await request(app).get("/api/restaurant/stock").set(auth)).status).toBe(403);
    await prisma.restaurant.update({ where: { id: "r1" }, data: { stockEnabled: true } });
    // Stock pas suivi : on commence par le compter.
    expect((await request(app).post("/api/restaurant/stock/m1/moves").set(auth).send({ kind: "RECEIPT", quantity: 5 })).status).toBe(409);
    expect((await request(app).patch("/api/restaurant/stock/m1").set(auth).send({ stock: 10, stockAlertAt: 4 })).body).toMatchObject({ stock: 10, low: false });
    const receipt = await request(app).post("/api/restaurant/stock/m1/moves").set(auth).send({ kind: "RECEIPT", quantity: 5, unitCost: 5000, note: "Arrivage" });
    expect(receipt.body).toMatchObject({ move: { kind: "RECEIPT", quantity: 5, stockAfter: 15, unitCost: 5000 }, item: { stock: 15, costPrice: 5000 } });
    expect((await request(app).post("/api/restaurant/stock/m1/moves").set(auth).send({ kind: "LOSS", quantity: 20 })).status).toBe(409);
    await request(app).post("/api/restaurant/stock/m1/moves").set(auth).send({ kind: "LOSS", quantity: 2, note: "Taché" });
    const count = await request(app).post("/api/restaurant/stock/m1/moves").set(auth).send({ kind: "INVENTORY", counted: 3 });
    expect(count.body).toMatchObject({ move: { kind: "INVENTORY", quantity: -10, stockAfter: 3 }, item: { stock: 3, low: true } });
    const history = await request(app).get("/api/restaurant/stock/moves").set(auth);
    expect(history.body.map((m: { kind: string; quantity: number }) => [m.kind, m.quantity])).toEqual([
      ["INVENTORY", -10],
      ["LOSS", -2],
      ["RECEIPT", 5],
      ["TRACK", 10],
    ]);
    await prisma.$disconnect();
  });
});

describe("stock complet des marchands", () => {
  it("entrée avec prix d'achat, perte et inventaire en boutique", async () => {
    const prisma = await realDb();
    await prisma.customer.create({ data: { id: "c1", phone: "+22890112233", name: "Ama" } });
    await prisma.merchant.create({ data: { id: "mc1", customerId: "c1", shopName: "Chez Ama", phone: "+22890112233", pickupAddress: "Bè" } });
    await prisma.stockItem.create({ data: { id: "s1", merchantId: "mc1", name: "Savon", shopQuantity: 10, price: 500 } });
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: secret });
    const auth = { authorization: `Bearer ${issueToken(secret, Date.now(), "customer", "c1", CUSTOMER_TOKEN_TTL_MS)}` };
    const adjust = (body: object) => request(app).post("/api/marchand/stock/items/s1/adjust").set(auth).send(body);
    expect((await adjust({ kind: "RECEIPT", delta: 20, unitCost: 300 })).body).toMatchObject({ shopQuantity: 30, costPrice: 300 });
    expect((await adjust({ kind: "LOSS", delta: 4 })).body).toMatchObject({ shopQuantity: 26 });
    expect((await adjust({ kind: "INVENTORY", counted: 25 })).body).toMatchObject({ shopQuantity: 25 });
    expect((await adjust({ delta: -1 })).body).toMatchObject({ shopQuantity: 24 });
    const moves = await request(app).get("/api/marchand/stock/items/s1/movements").set(auth);
    expect(moves.body.map((m: { kind: string; quantity: number; unitCost: number | null }) => [m.kind, m.quantity, m.unitCost])).toEqual([
      ["ADJUST", -1, null],
      ["INVENTORY", -1, null],
      ["LOSS", -4, null],
      ["RECEIPT", 20, 300],
    ]);
    await prisma.$disconnect();
  });
});
