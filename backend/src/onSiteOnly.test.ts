import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";

// Partenaire « sur place seulement » (onlineOrders = false) : commandes de table acceptées, commandes en ligne refusées.
const restaurant = {
  id: "r1",
  slug: "chez-ama",
  name: "Chez Ama",
  active: true,
  zoneId: "z-be",
  latitude: 6.1319,
  longitude: 1.2386,
  commissionRate: 10,
  minOrderAmount: 0,
  temporarilyClosed: false,
  closedUntil: null,
  openingHours: [],
  onlineOrders: false,
};
const TOKEN = "AbCdEfGh1234";
const ROOF = "RoofTop12345";

function db() {
  const state = { lists: [] as unknown[], orders: [] as Record<string, unknown>[], tables: [
      { id: "t5", restaurantId: "r1", number: 5, token: TOKEN, zoneId: null },
      { id: "t7", restaurantId: "r1", number: 7, token: ROOF, zoneId: "roof", zone: { name: "Rooftop" } },
    ] as Record<string, unknown>[],
  };
  const prisma = {
    settings: { findFirst: async () => ({ id: 1, foodMinFee: 500, foodPerKmFee: 150, foodMaxFee: 0, mobileMoneyEnabled: false }) },
    restaurant: { findFirst: async () => restaurant, findMany: async (args: unknown) => { state.lists.push(args); return []; } },
    zone: { findMany: async () => [{ id: "z-be", name: "Bè", latitude: 6.13, longitude: 1.24, active: true }] },
    menuItem: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        [
          { id: "m1", name: "Riz sauce", price: 2000, variants: [], addons: [] },
          { id: "vin", name: "Vin rouge", price: 3000, variants: [], addons: [], onSiteOnly: true },
        ].filter((m) => where.id.in.includes(m.id)),
    },
    restaurantTable: {
      findUnique: async ({ where }: { where: { token: string } }) => {
        const t = state.tables.find((x) => x.token === where.token);
        return t ? { ...t, restaurant: { slug: restaurant.slug, name: restaurant.name, active: true } } : null;
      },
    },
    // Rooftop : riz sauce 500 F plus cher, vin retiré.
    tableZoneItem: {
      findMany: async ({ where }: { where: { zoneId: string } }) =>
        where.zoneId === "roof"
          ? [
              { menuItemId: "m1", hidden: false, extra: 500 },
              { menuItemId: "vin", hidden: true, extra: 0 },
            ]
          : [],
    },
    order: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const o = { id: `o${state.orders.length + 1}`, ...data };
        state.orders.push(o);
        return o;
      },
    },
  } as unknown as PrismaClient;
  return { app: createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "" }), state };
}

const order = { acceptTerms: true, restaurantSlug: "chez-ama", customerName: "Koffi", paymentMethod: "CASH", items: [{ menuItemId: "m1", quantity: 2 }] };

describe("partenaire sur place seulement", () => {
  it("accepte la commande depuis le QR code d'une table", async () => {
    const { app, state } = db();
    await request(app).post("/api/orders").send({ ...order, tableToken: TOKEN }).expect(201);
    expect(state.orders).toHaveLength(1);
  });

  it("refuse la livraison et la commande à emporter en ligne", async () => {
    const { app, state } = db();
    const delivery = await request(app)
      .post("/api/orders")
      .send({ ...order, customerPhone: "90000000", fulfillment: "DELIVERY", latitude: 6.14, longitude: 1.22, address: "Bè, près du marché" })
      .expect(403);
    expect(delivery.body.error).toMatch(/sur place/);
    await request(app).post("/api/orders").send({ ...order, customerPhone: "90000000", fulfillment: "PICKUP" }).expect(403);
    expect(state.orders).toHaveLength(0);
  });

  it("n'apparaît pas dans la liste des restaurants des clients", async () => {
    const { app, state } = db();
    await request(app).get("/api/restaurants").expect(200);
    expect(JSON.stringify(state.lists)).toContain('"onlineOrders":true');
  });
});
