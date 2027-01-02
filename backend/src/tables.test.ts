import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import express from "express";
import { addTables, applyZone, isTableToken, newTableToken, tablesRouter } from "./tables.js";

// Commande sur place depuis le QR code d'une table : sans livreur ni frais, sans commission, numéro de la table gardé.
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
};
const TOKEN = "AbCdEfGh1234";
const ROOF = "RoofTop12345";

function db() {
  const state = { orders: [] as Record<string, unknown>[], tables: [
      { id: "t5", restaurantId: "r1", number: 5, token: TOKEN, zoneId: null },
      { id: "t7", restaurantId: "r1", number: 7, token: ROOF, zoneId: "roof", zone: { name: "Rooftop" } },
    ] as Record<string, unknown>[],
  };
  const prisma = {
    settings: { findFirst: async () => ({ id: 1, foodMinFee: 500, foodPerKmFee: 150, foodMaxFee: 0, mobileMoneyEnabled: false }) },
    restaurant: { findFirst: async () => restaurant, findMany: async () => [] },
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

describe("commande à table", () => {
  it("le QR code donne le restaurant et le numéro de la table", async () => {
    const { app } = db();
    const res = await request(app).get(`/api/tables/${TOKEN}`).expect(200);
    expect(res.body).toEqual({
      number: 5,
      restaurant: { slug: "chez-ama", name: "Chez Ama" },
      calls: true,
      focus: "MENU",
      bellSize: "SMALL",
      waiter: null,
      hasWaiter: false,
      services: [],
      availability: { open: true, reason: null },
      billPaidAt: null, // addition pas encore réglée (src/tableSession.ts)
    });
    await request(app).get("/api/tables/inconnu").expect(404);
  });

  it("sur place : sans livraison, commission obligatoire de 5 %, sans numéro de téléphone, table gardée", async () => {
    const { app, state } = db();
    const res = await request(app).post("/api/orders").send({ ...order, tableToken: TOKEN, fulfillment: "DELIVERY" }).expect(201);
    expect(res.body).toMatchObject({ total: 4000, tableNumber: 5 });
    expect(state.orders[0]).toMatchObject({
      fulfillment: "PICKUP",
      tableNumber: 5,
      deliveryFee: 0,
      commission: 200, // commission obligatoire de 5 % (22 décembre 2026)
      customerPhone: "",
      address: "Sur place, table 5 chez Chez Ama",
    });
  });

  it("refuse un QR code inconnu ou d'un autre restaurant", async () => {
    const { app, state } = db();
    await request(app).post("/api/orders").send({ ...order, tableToken: "ZZZZZZZZZZZZ" }).expect(400);
    await request(app).post("/api/orders").send({ ...order, tableToken: TOKEN, restaurantSlug: "autre" }).expect(400);
    expect(state.orders).toHaveLength(0);
  });

  it("hors table, le numéro de téléphone reste obligatoire", async () => {
    const { app } = db();
    const res = await request(app).post("/api/orders").send({ ...order, fulfillment: "PICKUP" }).expect(400);
    expect(res.body.error).toContain("téléphone");
    await request(app).post("/api/orders").send({ ...order, fulfillment: "PICKUP", customerPhone: "90112233" }).expect(201);
  });

  it("plat sur place uniquement : accepté à table, refusé en livraison et à emporter", async () => {
    const { app, state } = db();
    const wine = { ...order, items: [{ menuItemId: "m1", quantity: 1 }, { menuItemId: "vin", quantity: 1 }] };
    const res = await request(app).post("/api/orders").send({ ...wine, fulfillment: "PICKUP", customerPhone: "90112233" }).expect(400);
    expect(res.body.error).toContain("Vin rouge");
    await request(app).post("/api/orders").send({ ...wine, fulfillment: "DELIVERY", customerPhone: "90112233", address: "Rue 12, Bè", zoneId: "z-be" }).expect(400);
    expect(state.orders).toHaveLength(0);
    await request(app).post("/api/orders").send({ ...wine, tableToken: TOKEN }).expect(201);
    expect(state.orders).toHaveLength(1);
  });

  it("table d'une zone : prix de la zone, plat retiré refusé, zone dans l'adresse", async () => {
    const { app, state } = db();
    const info = await request(app).get(`/api/tables/${ROOF}`).expect(200);
    expect(info.body).toMatchObject({ number: 7, zone: "Rooftop" });
    const res = await request(app).post("/api/orders").send({ ...order, tableToken: ROOF }).expect(201);
    expect(res.body).toMatchObject({ total: 5000 });
    expect(state.orders[0]).toMatchObject({ address: "Sur place, table 7 (Rooftop) chez Chez Ama" });
    const wine = await request(app)
      .post("/api/orders")
      .send({ ...order, tableToken: ROOF, items: [{ menuItemId: "vin", quantity: 1 }] })
      .expect(400);
    expect(wine.body.error).toContain("Rooftop");
    expect(state.orders).toHaveLength(1);
  });
});

describe("zones de tables", () => {
  it("carte d'une zone : plat retiré, prix du plat et de ses variantes décalés, jamais sous 0", () => {
    const items = [
      { id: "a", price: 2000, variants: [{ price: 1500 }, { price: 2500 }] },
      { id: "b", price: 1000, variants: [] },
      { id: "c", price: 300, variants: [] },
      { id: "d", price: 800, variants: [] },
    ];
    const rules = new Map([
      ["a", { hidden: false, extra: 500 }],
      ["b", { hidden: true, extra: 0 }],
      ["c", { hidden: false, extra: -500 }],
    ]);
    expect(applyZone(items, rules)).toEqual([
      { id: "a", price: 2500, variants: [{ price: 2000 }, { price: 3000 }] },
      { id: "c", price: 0, variants: [] },
      { id: "d", price: 800, variants: [] },
    ]);
    expect(applyZone(items, new Map())).toBe(items);
  });

  it("crée une zone avec ses tables, règle ses plats, la supprime sans toucher aux tables", async () => {
    const tables = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `t${n}`, restaurantId: "r1", number: n, token: `tok${n}`, zoneId: null as string | null }));
    const zones: { id: string; restaurantId: string; name: string; sortOrder: number }[] = [];
    let rules: { zoneId: string; menuItemId: string; hidden: boolean; extra: number }[] = [];
    const prisma = {
      tableZone: {
        count: async () => zones.length,
        create: async ({ data }: { data: Omit<(typeof zones)[number], "id"> }) => {
          const z = { id: `z${zones.length + 1}`, ...data };
          zones.push(z);
          return z;
        },
        findFirst: async ({ where }: { where: { id: string; restaurantId: string } }) => zones.find((z) => z.id === where.id && z.restaurantId === where.restaurantId) ?? null,
        findMany: async () => zones.map((z) => ({ id: z.id, name: z.name, items: rules.filter((r) => r.zoneId === z.id) })),
        update: async ({ where, data }: { where: { id: string }; data: { name: string } }) => Object.assign(zones.find((z) => z.id === where.id)!, data),
        delete: async ({ where }: { where: { id: string } }) => zones.splice(zones.findIndex((z) => z.id === where.id), 1),
      },
      restaurant: { findUnique: async () => ({ active: true, temporarilyClosed: false, closedUntil: null, openingHours: [] }) },
      restaurantStaff: { findMany: async () => [] },
      zoneService: { deleteMany: async () => ({ count: 0 }) },
      tableZoneItem: {
        deleteMany: async ({ where }: { where: { zoneId: string } }) => (rules = rules.filter((r) => r.zoneId !== where.zoneId)),
        create: async ({ data }: { data: (typeof rules)[number] }) => rules.push(data),
      },
      menuItem: { findMany: async () => [{ id: "m1", name: "Riz", category: "Plats", price: 2000, variants: [] }] },
      restaurantTable: {
        findMany: async () => tables,
        findFirst: async ({ where }: { where: { id: string } }) => tables.find((t) => t.id === where.id) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: { zoneId: string | null } }) => Object.assign(tables.find((t) => t.id === where.id)!, data),
        updateMany: async ({ where, data }: { where: { zoneId?: string; number?: { gte: number; lte: number } }; data: { zoneId: string | null } }) =>
          tables
            .filter((t) => (where.zoneId ? t.zoneId === where.zoneId : t.number >= where.number!.gte && t.number <= where.number!.lte))
            .forEach((t) => (t.zoneId = data.zoneId)),
      },
    } as unknown as PrismaClient;
    const app = express().use(express.json()).use("/tables", tablesRouter(prisma, () => "r1"));

    await request(app).post("/tables/zones").send({ name: "  " }).expect(400);
    const created = await request(app).post("/tables/zones").send({ name: "Rooftop", from: 4, to: 6 }).expect(201);
    expect(created.body.zones).toEqual([{ id: "z1", name: "Rooftop", items: [], openingHours: [], openMode: "FOLLOW", openUntil: null, availability: { open: true, reason: null } }]);
    expect(created.body.menu).toHaveLength(1);
    expect(tables.filter((t) => t.zoneId === "z1").map((t) => t.number)).toEqual([4, 5, 6]);

    // Seuls les plats du restaurant avec une vraie règle sont gardés.
    await request(app)
      .put("/tables/zones/z1/items")
      .send({ items: [{ menuItemId: "m1", extra: 500 }, { menuItemId: "autre", hidden: true }] })
      .expect(200);
    expect(rules).toEqual([{ zoneId: "z1", menuItemId: "m1", hidden: false, extra: 500 }]);

    await request(app).patch("/tables/t1").send({ zoneId: "z1" }).expect(200);
    expect(tables[0].zoneId).toBe("z1");
    await request(app).patch("/tables/t1").send({ zoneId: "inconnue" }).expect(404);

    await request(app).delete("/tables/zones/z1").expect(200);
    expect(zones).toHaveLength(0);
    expect(rules).toHaveLength(0);
    expect(tables.every((t) => t.zoneId === null)).toBe(true);
  });
});

describe("tables d'un restaurant", () => {
  it("liens aléatoires de 12 caractères", () => {
    const a = newTableToken();
    expect(isTableToken(a)).toBe(true);
    expect(a).not.toBe(newTableToken());
    expect(isTableToken("../admin")).toBe(false);
  });

  it("numérote les nouvelles tables à la suite, 200 au maximum", async () => {
    const rows: { restaurantId: string; number: number; token: string }[] = [{ restaurantId: "r1", number: 3, token: newTableToken() }];
    const prisma = {
      restaurantTable: {
        findMany: async () => [...rows].sort((a, b) => a.number - b.number),
        create: async ({ data }: { data: (typeof rows)[number] }) => rows.push(data),
      },
    } as unknown as PrismaClient;
    const list = await addTables(prisma, "r1", 3);
    expect(list?.map((t) => t.number)).toEqual([3, 4, 5, 6]);
    expect(await addTables(prisma, "r1", 197)).toBeNull();
  });
});
