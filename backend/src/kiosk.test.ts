import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { isKioskToken, kioskScreen, newKioskToken } from "./kiosk.js";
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
  const state = {
    orders: [] as Record<string, unknown>[],
    counters: new Map<string, number>(),
    devices: [] as { id: string; restaurantId: string; number: number; name: string; lastSeenAt: Date | null }[],
  };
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
    // Compteur du jour : augmenté en une seule écriture (upsert), comme sur D1.
    kioskCounter: {
      upsert: async ({ where, create }: { where: { restaurantId_day: { restaurantId: string; day: string } }; create: { last: number } }) => {
        const key = `${where.restaurantId_day.restaurantId}:${where.restaurantId_day.day}`;
        const last = state.counters.has(key) ? state.counters.get(key)! + 1 : create.last;
        state.counters.set(key, last);
        return { last };
      },
    },
    kioskDevice: {
      findMany: async ({ where }: { where: { restaurantId: string } }) => state.devices.filter((d) => d.restaurantId === where.restaurantId),
      findFirst: async ({ where }: { where: { id: string; restaurantId: string } }) => state.devices.find((d) => d.id === where.id && d.restaurantId === where.restaurantId) ?? null,
      create: async ({ data }: { data: { restaurantId: string; number: number; name: string; lastSeenAt: Date } }) => {
        const d = { id: `b${state.devices.length + 1}`, ...data };
        state.devices.push(d);
        return { id: d.id, number: d.number, name: d.name };
      },
      update: async ({ where, data }: { where: { id: string }; data: { lastSeenAt: Date } }) => {
        const d = state.devices.find((x) => x.id === where.id)!;
        d.lastSeenAt = data.lastSeenAt;
        return { id: d.id, number: d.number, name: d.name };
      },
    },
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

  it("plusieurs bornes, un seul lien : chacune a son nom, les numéros se suivent, le nom va sur la commande", async () => {
    const { app, state } = db(6);
    const a = await request(app).post(`/api/borne/${TOKEN}/bornes`).send({ name: "  Entrée  " }).expect(201);
    const b = await request(app).post(`/api/borne/${TOKEN}/bornes`).send({}).expect(201);
    expect(a.body).toMatchObject({ number: 1, name: "Entrée" });
    expect(b.body).toMatchObject({ number: 2, name: "Borne 2" });
    const r1 = await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN, kioskDeviceId: a.body.id }).expect(201);
    const r2 = await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN, kioskDeviceId: b.body.id }).expect(201);
    expect([r1.body.kioskNumber, r2.body.kioskNumber]).toEqual([7, 8]);
    expect(r1.body.kioskDeviceName).toBe("Borne 1 · Entrée");
    expect(state.orders[0]).toMatchObject({ kioskDeviceId: a.body.id, kioskDeviceName: "Borne 1 · Entrée" });
    expect(state.orders[1]).toMatchObject({ kioskDeviceId: b.body.id, kioskDeviceName: "Borne 2" });
  });

  it("borne d'un autre restaurant ou inconnue : la commande passe sans nom de borne", async () => {
    const { app, state } = db();
    state.devices.push({ id: "x1", restaurantId: "autre", number: 1, name: "Ailleurs", lastSeenAt: null });
    await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN, kioskDeviceId: "x1" }).expect(201);
    expect(state.orders[0]).toMatchObject({ kioskDeviceId: null, kioskDeviceName: null });
  });

  it("signe de vie : borne connue mise à jour, borne retirée ou lien faux : 404", async () => {
    const { app, state } = db();
    const a = await request(app).post(`/api/borne/${TOKEN}/bornes`).send({ name: "Comptoir" }).expect(201);
    const ping = await request(app).post(`/api/borne/${TOKEN}/bornes/${a.body.id}/ping`).expect(200);
    expect(ping.body).toMatchObject({ name: "Comptoir" });
    expect(state.devices[0].lastSeenAt).toBeInstanceOf(Date);
    await request(app).post(`/api/borne/${TOKEN}/bornes/inconnue/ping`).expect(404);
    await request(app).post(`/api/borne/kZZZZZZZZZZZZZZZZ/bornes`).send({}).expect(404);
  });

  it("restaurant réglé « en cuisine après paiement » : la borne le sait à la commande", async () => {
    const { app } = db();
    Object.assign(restaurant, { kioskPayFirst: true });
    try {
      const res = await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN }).expect(201);
      expect(res.body.payBeforeKitchen).toBe(true);
    } finally {
      Object.assign(restaurant, { kioskPayFirst: false });
    }
    const res = await request(app).post("/api/orders").send({ ...order, kioskToken: TOKEN }).expect(201);
    expect(res.body.payBeforeKitchen).toBe(false);
  });

  it("écran client : à payer, en préparation, prête", () => {
    expect(
      kioskScreen([
        { kioskNumber: 1, status: "READY", paymentStatus: "PAID" },
        { kioskNumber: 2, status: "PENDING", paymentStatus: "UNPAID" },
        { kioskNumber: 3, status: "PENDING", paymentStatus: "PAID" },
        { kioskNumber: 4, status: "PREPARING", paymentStatus: "PAID" },
        { kioskNumber: null, status: "PREPARING", paymentStatus: "PAID" },
      ], true),
    ).toEqual({ toPay: [2], preparing: [3, 4], ready: [1] });
    // Restaurant réglé « tout de suite » : rien à payer avant la cuisine.
    expect(kioskScreen([{ kioskNumber: 2, status: "PENDING", paymentStatus: "UNPAID" }], false)).toEqual({ toPay: [], preparing: [2], ready: [] });
  });
});
