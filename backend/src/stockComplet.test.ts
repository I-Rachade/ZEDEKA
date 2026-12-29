import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { CUSTOMER_TOKEN_TTL_MS, issueToken } from "./auth.js";
import { takeStock } from "./stock.js";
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

describe("stock de cuisine", () => {
  it("ingrédients, achat en sacs, sortie, perte, inventaire et bilan", async () => {
    const prisma = await realDb();
    await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await prisma.restaurant.create({ data: { id: "r1", slug: "maquis", name: "Maquis Ama", phone: "+22890000001", address: "Bè", zoneId: "z1" } });
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: secret });
    const auth = { authorization: `Bearer ${issueToken(secret, Date.now(), "restaurant", "r1")}` };
    expect((await request(app).get("/api/restaurant/kitchen-stock").set(auth)).status).toBe(403);
    await prisma.restaurant.update({ where: { id: "r1" }, data: { kitchenStockEnabled: true } });
    const created = await request(app).post("/api/restaurant/kitchen-stock").set(auth).send({ name: "Spaghetti", unit: "kg", quantity: 5, alertAt: 10, packLabel: "carton", packSize: 10 });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({ quantity: 5, low: true });
    const move = (body: object) => request(app).post(`/api/restaurant/kitchen-stock/${id}/moves`).set(auth).send(body);
    expect((await move({ kind: "PURCHASE", packs: 2, totalCost: 12000, supplier: "Marché de Bè" })).body).toMatchObject({ move: { quantity: 20, unitCost: 600, totalCost: 12000 }, ingredient: { quantity: 25, costPrice: 600, low: false } });
    expect((await move({ kind: "KITCHEN", quantity: 3.25 })).body.ingredient.quantity).toBe(21.75);
    expect((await move({ kind: "LOSS", quantity: 30 })).status).toBe(409);
    await move({ kind: "LOSS", quantity: 0.75, note: "Mouillé" });
    expect((await move({ kind: "INVENTORY", counted: 20 })).body).toMatchObject({ move: { kind: "INVENTORY", quantity: -1 }, ingredient: { quantity: 20 } });
    const report = await request(app).get("/api/restaurant/kitchen-stock/report?days=7").set(auth);
    expect(report.body.lines[0]).toMatchObject({ name: "Spaghetti", purchased: 20, purchaseCost: 12000, kitchen: 3.25, kitchenCost: 1950, lost: 0.75, lossCost: 450, gap: -1, gapCost: -600 });
    expect(report.body.daily).toHaveLength(7);
    const moves = await request(app).get("/api/restaurant/kitchen-stock/moves").set(auth);
    expect(moves.body.map((m: { kind: string }) => m.kind)).toEqual(["INVENTORY", "LOSS", "KITCHEN", "PURCHASE", "START"]);
    await prisma.$disconnect();
  });
});

describe("recettes du stock de cuisine", () => {
  it("chaque plat vendu retire ses ingrédients ; coût de revient, marge et écart à l'inventaire", async () => {
    const prisma = await realDb();
    await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await prisma.restaurant.create({ data: { id: "r1", slug: "maquis", name: "Maquis Ama", phone: "+22890000001", address: "Bè", zoneId: "z1", kitchenStockEnabled: true } });
    await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Plats", name: "Spaghetti omelette", price: 1500 } });
    await prisma.menuItem.create({ data: { id: "m2", restaurantId: "r1", category: "Boissons", name: "Eau", price: 300 } });
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: secret });
    const auth = { authorization: `Bearer ${issueToken(secret, Date.now(), "restaurant", "r1")}` };
    const add = async (body: object) => (await request(app).post("/api/restaurant/kitchen-stock").set(auth).send(body)).body.id as string;
    const pasta = await add({ name: "Spaghetti", unit: "kg", quantity: 10, costPrice: 600 });
    const oil = await add({ name: "Huile", unit: "L", quantity: 5, costPrice: 1500 });
    const egg = await add({ name: "Œufs", unit: "piece", quantity: 30, costPrice: 100 });

    // Recette : 150 g de spaghetti, 2 cl d'huile, 2 œufs. Coût 90 + 30 + 200 = 320 FCFA, marge 79 %.
    const put = await request(app)
      .put("/api/restaurant/kitchen-stock/recipes/m1")
      .set(auth)
      .send({ lines: [{ ingredientId: pasta, quantity: 0.15 }, { ingredientId: oil, quantity: 0.02 }, { ingredientId: egg, quantity: 2 }] });
    expect(put.status).toBe(201);
    expect(put.body).toMatchObject({ name: "Spaghetti omelette", cost: 320, margin: 79, missingPrice: false });

    // 4 plats et 3 eaux vendus : seuls les ingrédients du plat sortent.
    const items = await prisma.menuItem.findMany();
    const restore = await takeStock(prisma, [{ menuItemId: "m1", quantity: 4 }, { menuItemId: "m2", quantity: 3 }], items);
    const qty = async (id: string) => (await prisma.ingredient.findUniqueOrThrow({ where: { id } })).quantity;
    expect([await qty(pasta), await qty(oil), await qty(egg)]).toEqual([9.4, 4.92, 22]);
    // Commande finalement pas créée : tout revient.
    await restore();
    expect([await qty(pasta), await qty(oil), await qty(egg)]).toEqual([10, 5, 30]);
    await takeStock(prisma, [{ menuItemId: "m1", quantity: 10 }], items);
    expect(await qty(pasta)).toBe(8.5);

    // Inventaire : il reste 8 kg au lieu de 8,5 kg. L'écart (500 g, 300 FCFA) se voit au bilan, à côté du théorique.
    await request(app).post(`/api/restaurant/kitchen-stock/${pasta}/moves`).set(auth).send({ kind: "INVENTORY", counted: 8 });
    const report = await request(app).get("/api/restaurant/kitchen-stock/report?days=1").set(auth);
    expect(report.body.lines.find((l: { id: string }) => l.id === pasta)).toMatchObject({ sold: 1.5, soldCost: 900, gap: -0.5, gapCost: -300 });
    expect(report.body.total.soldCost).toBe(3200);

    // Recette vidée : le plat n'en a plus.
    await request(app).put("/api/restaurant/kitchen-stock/recipes/m1").set(auth).send({ lines: [] });
    expect((await request(app).get("/api/restaurant/kitchen-stock/recipes").set(auth)).body).toEqual([]);
    expect((await request(app).put("/api/restaurant/kitchen-stock/recipes/m1").set(auth).send({ lines: [{ ingredientId: "inconnu", quantity: 1 }] })).status).toBe(400);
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
