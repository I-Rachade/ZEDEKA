import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { isKioskToken, newKioskToken } from "./kiosk.js";
import { isTableToken } from "./tables.js";

// Borne de commande : le client commande seul sur la tablette du restaurant et paie au comptoir.
const TOKEN = "kAbCdEfGh12345678";
const restaurant = {
  id: "r1",
  slug: "chez-ama",
  name: "Chez Ama",
  active: true,
  zoneId: "z-be",
  latitude: 6.1319,
  longitude: 1.2386,
  commissionRate: 10,
  minOrderAmount: 5000,
  temporarilyClosed: false,
  closedUntil: null,
  openingHours: [],
  kioskToken: TOKEN,
  kioskEnabled: true,
};

function db(lastNumber: number | null = null) {
  const state = { orders: [] as Record<string, unknown>[] };
  const prisma = {
    settings: { findFirst: async () => ({ id: 1, foodMinFee: 500, foodPerKmFee: 150, foodMaxFee: 0, mobileMoneyEnabled: true }) },
    restaurant: {
      findFirst: async () => restaurant,
      findMany: async () => [],
      findUnique: async ({ where }: { where: { kioskToken?: string } }) => (where.kioskToken === restaurant.kioskToken ? restaurant : null),
    },
    zone: { findMany: async () => [{ id: "z-be", name: "Bè", latitude: 6.13, longitude: 1.24, active: true }] },
    menuItem: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        [
          { id: "m1", name: "Riz sauce", price: 2000, variants: [], addons: [] },
          { id: "vin", name: "Vin rouge", price: 3000, variants: [], addons: [], onSiteOnly: true },
        ].filter((m) => where.id.in.includes(m.id)),
    },
    restaurantTable: { findUnique: async () => null },
    order: {
      findFirst: async () => (lastNumber === null ? null : { kioskNumber: lastNumber }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const o = { id: `o${state.orders.length + 1}`, code: "ZD-TEST-0001", ...data };
        state.orders.push(o);
        return o;
      },
    },
  } as unknown as PrismaClient;
  return { app: createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "" }), state };
}

const order = { acceptTerms: true, restaurantSlug: "chez-ama", customerName: "", paymentMethod: "MOBILE_MONEY", items: [{ menuItemId: "m1", quantity: 1 }] };

describe("borne de commande", () => {
  it("lien de borne : long, aléatoire, distinct d'un QR code de table", () => {
    const t = newKioskToken();
    expect(isKioskToken(t)).toBe(true);
    expect(isTableToken(t)).toBe(false);
    expect(newKioskToken()).not.toBe(t);
    expect(isKioskToken("AbCdEfGh1234")).toBe(false);
  });

  it("le lien donne le restaurant ; un lien inconnu, 404", async () => {
    const { app } = db();
    const res = await request(app).get(`/api/borne/${TOKEN}`).expect(200);
    expect(res.body).toEqual({ restaurant: { slug: "chez-ama", name: "Chez Ama" } });
    await request(app).get("/api/borne/kZZZZZZZZZZZZZZZZ").expect(404);
    await request(app).get("/api/borne/n-importe-quoi").expect(404);
  });

  it("à emporter, sans prénom ni numéro : payé au comptoir, numéro d'appel, sans minimum, commission obligatoire de 5 %", async () => {
    const { app, state } = db(6);
    const res = await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN }).expect(201);
    expect(res.body).toMatchObject({ total: 2000, kioskNumber: 7 });
    expect(state.orders[0]).toMatchObject({
      fulfillment: "PICKUP",
      paymentMethod: "CASH",
      kioskNumber: 7,
      tableNumber: null,
      customerName: "Borne n° 7",
      customerPhone: "",
      customerId: null,
      deliveryFee: 0,
      commission: 100, // commission obligatoire de 5 % (22 décembre 2026)
      address: "Borne, à emporter chez Chez Ama",
    });
  });

  it("sur place avec prénom : premier numéro du jour, plat « sur place uniquement » permis", async () => {
    const { app, state } = db();
    await request(app)
      .post("/api/orders")
      .send({ ...order, customerName: "Afi", kioskToken: TOKEN, kioskMode: "SUR_PLACE", items: [{ menuItemId: "vin", quantity: 1 }] })
      .expect(201);
    expect(state.orders[0]).toMatchObject({ kioskNumber: 1, customerName: "Afi", address: "Borne, sur place chez Chez Ama" });
  });

  it("à emporter : un plat « sur place uniquement » est refusé", async () => {
    const { app } = db();
    await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN, items: [{ menuItemId: "vin", quantity: 1 }] }).expect(400);
  });

  it("refuse une borne arrêtée ou inconnue", async () => {
    const { app, state } = db();
    const res = await request(app).post("/api/orders").send({ ...order, kioskToken: "kZZZZZZZZZZZZZZZZ" }).expect(400);
    expect(res.body.error).toMatch(/borne/);
    expect(state.orders).toHaveLength(0);
  });

  it("module borne éteint par l'équipe : lien introuvable, commande refusée", async () => {
    const { app, state } = db();
    restaurant.kioskEnabled = false;
    try {
      await request(app).get(`/api/borne/${TOKEN}`).expect(404);
      await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN }).expect(400);
      expect(state.orders).toHaveLength(0);
    } finally {
      restaurant.kioskEnabled = true;
    }
  });

  it("hors borne, le prénom reste obligatoire", async () => {
    const { app } = db();
    const res = await request(app).post("/api/orders").send({ ...order, paymentMethod: "CASH", customerPhone: "90 12 34 56", fulfillment: "PICKUP" }).expect(400);
    expect(res.body.error).toMatch(/customerName|caractère/);
  });
});
