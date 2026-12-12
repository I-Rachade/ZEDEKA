import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

// Prix de la livraison et création de la commande : simulés (testés ailleurs).
vi.mock("./parcel.js", async (orig) => ({
  ...(await orig<typeof import("./parcel.js")>()),
  priceParcel: async () => ({ km: 4, fee: 1000, extraFee: 0, zoneId: "z1" }),
}));
vi.mock("./offers.js", async (orig) => ({
  ...(await orig<typeof import("./offers.js")>()),
  merchantParcelsThisMonth: async () => 0,
}));
vi.mock("./util.js", async (orig) => ({
  ...(await orig<typeof import("./util.js")>()),
  getSettings: async () => ({ merchantFlatFrom: 0, merchantFlatFee: 0 }),
  createOrderWithCode: async (_p: unknown, data: Record<string, unknown>) => ({ id: "o1", code: "ZD-COLIS-0001", ...data }),
}));

const { liveCartForBot, liveSaleRouter } = await import("./liveSale.js");
const { merchantIdOf, placeMerchantLive } = await import("./liveMerchant.js");
const { merchantNet } = await import("./parcel.js");

// Vente en live d'un marchand de colis (appli marchand) : ses articles sont son stock avec un prix ; la commande
// devient un colis de sa boutique vers l'acheteur, payé à la livraison, commission retenue sur son reversement.
const NOON = new Date("2026-12-12T12:00:00Z");
const STOCK = [
  { id: "sac", name: "Sac rouge", price: 7000, quantity: 2, shopQuantity: 1 },
  { id: "robe", name: "Robe", price: 10000, quantity: 0, shopQuantity: 0 },
];
const MERCHANT = {
  id: "m1",
  shopName: "Mela Store",
  pickupAddress: "Adidogomé",
  pickupLatitude: 6.17,
  pickupLongitude: 1.2,
  customerId: "u1",
  liveEnabled: true,
  liveFeeMode: "COMMISSION",
  liveCommissionRate: 10,
  liveMonthlyFee: null,
};

function fakePrisma() {
  const carts: Record<string, unknown>[] = [];
  const sessions: Record<string, unknown>[] = [];
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? true : row[k] === v));
  const prisma = {
    merchant: {
      findUniqueOrThrow: async () => MERCHANT,
      findFirst: async ({ where }: { where: { id: string } }) => (where.id === "m1" ? MERCHANT : null),
    },
    stockItem: { findMany: async () => STOCK },
    parcelCategory: { findMany: async () => [{ id: "cat-grand", name: "Grand colis" }, { id: "cat-petit", name: "Petit colis" }] },
    liveSession: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => sessions.find((s) => matches(s, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) => sessions.filter((s) => matches(s, where)),
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const s = { id: `s${sessions.length + 1}`, status: "OPEN", startedAt: NOON, lastSeq: 0, readerStartedAt: null, ...data };
        sessions.push(s);
        return s;
      },
    },
    liveCart: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => carts.find((c) => matches(c, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) => carts.filter((c) => matches(c, where)),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const c = { id: `c${carts.length + 1}`, status: "OPEN", createdAt: NOON, ...data };
        carts.push(c);
        return c;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(carts.find((c) => c.id === where.id)!, data),
    },
    liveComment: { findMany: async () => [], findFirst: async () => null, createMany: async () => ({ count: 0 }) },
  } as unknown as PrismaClient;
  return { prisma, carts };
}

function app(prisma: PrismaClient) {
  const a = express();
  a.use(express.json());
  a.use("/live-sales", liveSaleRouter(prisma, () => ({ kind: "MERCHANT", id: "m1" }), { whatsapp: async () => "22878278744" }));
  return a;
}

describe("vente en live d'un marchand", () => {
  it("articles = stock avec un prix ; le panier est noté au nom du marchand", async () => {
    const { prisma, carts } = fakePrisma();
    const a = app(prisma);
    const view = await request(a).get("/live-sales");
    expect(view.body.products.map((p: { id: string }) => p.id)).toEqual(["sac"]);
    expect(view.body.terms).toEqual({ mode: "COMMISSION", commissionRate: 10, monthlyFee: null });

    await request(a).post("/live-sales/sessions").send({});
    const c = await request(a).post("/live-sales/carts").send({ buyer: "ama", items: [{ menuItemId: "sac", quantity: 2 }] });
    expect(c.status).toBe(201);
    expect(c.body.amount).toBe(14000);
    expect(carts[0]).toMatchObject({ merchantId: "m1" });
    expect(carts[0].restaurantId ?? null).toBeNull();
    // Article épuisé (stock à 0) : refusé.
    expect((await request(a).post("/live-sales/carts").send({ buyer: "kofi", items: [{ menuItemId: "robe", quantity: 1 }] })).status).toBe(400);
  });

  it("le robot reprend le panier avec un identifiant marchand", async () => {
    const { prisma, carts } = fakePrisma();
    carts.push({ id: "c1", code: "ZK4821", status: "OPEN", merchantId: "m1", restaurantId: null, createdAt: NOON, items: JSON.stringify([{ menuItemId: "sac", quantity: 2 }]) });
    const found = await liveCartForBot(prisma, "ZK4821", NOON);
    expect(found).toMatchObject({ code: "ZK4821", restaurant: { slug: "merchant:m1", name: "Mela Store" } });
    expect(merchantIdOf("merchant:m1")).toBe("m1");
    expect(merchantIdOf("mela-store")).toBeNull();
  });

  it("la commande crée un colis payé à la livraison, avec la commission du live", async () => {
    const { prisma, carts } = fakePrisma();
    carts.push({ id: "c1", code: "ZK4821", status: "OPEN", merchantId: "m1", restaurantId: null, createdAt: NOON, items: JSON.stringify([{ menuItemId: "sac", quantity: 2 }]) });
    const placed = await placeMerchantLive(
      prisma,
      "m1",
      { code: "ZK4821", customerName: "Akos", customerPhone: "+22890000001", drop: { latitude: 6.13, longitude: 1.22 }, note: "Vente en live ZK4821" },
      { frontendOrigin: "https://zedeka.poinderecharge.com" },
      NOON,
    );
    expect(placed).toEqual({ code: "ZD-COLIS-0001", total: 15000, trackUrl: "https://zedeka.poinderecharge.com/commande/ZD-COLIS-0001" });
    expect(carts[0]).toMatchObject({ status: "ORDERED", orderCode: "ZD-COLIS-0001" });

    const again = await placeMerchantLive(prisma, "m1", { code: "ZK4821", customerName: "Akos", customerPhone: "+22890000001", drop: { latitude: 6.13, longitude: 1.22 }, note: "" }, { frontendOrigin: "x" }, NOON);
    expect(again).toMatchObject({ error: expect.stringContaining("introuvable") });
  });

  it("reversement : contre-remboursement moins la commission du live", () => {
    // L'acheteur paie 14 000 F d'articles et 1 000 F de livraison ; Zedeka garde la livraison et 10 %.
    expect(merchantNet({ cashCollected: 15000, total: 15000, deliveryFee: 1000, extraFee: 0, discount: 0, commission: 1400 })).toBe(12600);
    // Colis ordinaire : pas de commission.
    expect(merchantNet({ cashCollected: 15000, total: 15000, deliveryFee: 1000, extraFee: 0, discount: 0, commission: 0 })).toBe(14000);
  });
});
