import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";

// Audit du 15 décembre 2026, côté client : routes publiques (suivi, détail, code promo, carte).
const SECRET = "a".repeat(64);
const settings = { findFirst: async () => ({ id: 1 }), findUnique: async () => ({ id: 1 }), upsert: async () => ({ id: 1 }), create: async () => ({ id: 1 }) };
const appFor = (prisma: Record<string, unknown>) =>
  createApp({ settings, ...prisma } as unknown as PrismaClient, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });

describe("suivi d'une commande facturée à l'entreprise", () => {
  const order = {
    code: "ZD-AAAA-BBBB",
    type: "FOOD",
    status: "CONFIRMED",
    paymentMethod: "CASH",
    paymentStatus: "UNPAID",
    companyId: "co1",
    total: 3000,
    assignments: [],
    partnerLink: null,
    driver: null,
    locationRequest: null,
    parcelCategory: null,
  };
  it("billedToCompany : rien à payer, sans révéler l'entreprise", async () => {
    const res = await request(appFor({ order: { findUnique: async () => order } })).get("/api/orders/ZD-AAAA-BBBB").expect(200);
    expect(res.body.billedToCompany).toBe(true);
    expect(res.body).not.toHaveProperty("companyId");
    const own = await request(appFor({ order: { findUnique: async () => ({ ...order, companyId: null }) } })).get("/api/orders/ZD-AAAA-BBBB").expect(200);
    expect(own.body.billedToCompany).toBe(false);
  });
});

describe("ancienne commande sans compte ni clé du reçu", () => {
  const old = { id: "o1", code: "ZD-AAAA-BBBB", type: "FOOD", status: "PICKED_UP", customerId: null, receiptKeyHash: null, deliveryCode: "NZINGA 42", handedOverAt: null, driver: null, restaurant: null };
  it("le code seul n'ouvre plus le détail ni le code de livraison", async () => {
    const app = appFor({ order: { findUnique: async () => old } });
    await request(app).get("/api/orders/ZD-AAAA-BBBB/details").expect(403);
    const receipt = await request(app).get("/api/orders/ZD-AAAA-BBBB/receipt").expect(200);
    expect(receipt.body).toMatchObject({ allowed: false, deliveryCode: null });
  });
});

describe("aperçu d'un code promo à la caisse", () => {
  const rule = { id: "p1", code: "ZEDEKA10", kind: "AMOUNT", value: 500, maxDiscount: null, minSubtotal: 0, restaurantId: null, startsAt: null, endsAt: null, maxUses: null, perCustomer: 0, active: true, payer: "ZEDEKA", title: null };
  const app = appFor({
    promo: { findUnique: async () => rule },
    restaurant: { findFirst: async () => ({ id: "r1" }) },
    order: { count: async () => 0 },
  });
  const body = { code: "ZEDEKA10", restaurantSlug: "chez-ama", subtotal: 4000, deliveryFee: 500 };

  it("même règle qu'à la commande : refusé en retrait payé en espèces, accepté en livraison", async () => {
    const pickup = await request(app).post("/api/promos/check").send({ ...body, fulfillment: "PICKUP", paymentMethod: "CASH" }).expect(400);
    expect(pickup.body.error).toBe("Ce code vaut pour la livraison, ou un retrait payé par mobile money");
    await request(app).post("/api/promos/check").send({ ...body, fulfillment: "PICKUP", paymentMethod: "MOBILE_MONEY" }).expect(200);
    // Anciens écrans sans ces champs : livraison.
    await request(app).post("/api/promos/check").send(body).expect(200);
  });
});

describe("prix barrés de la carte", () => {
  const promo = { id: "p1", code: "AMA15", kind: "PERCENT", value: 15, maxDiscount: null, minSubtotal: 0, restaurantId: "r1", startsAt: null, endsAt: null, maxUses: 10, perCustomer: 1, active: true, payer: "RESTAURANT", title: null, createdAt: new Date() };
  function app(uses: number, customerUses = 0) {
    return appFor({
      restaurant: { findFirst: async () => ({ id: "r1", slug: "chez-ama", name: "Chez Ama", active: true, temporarilyClosed: false, closedUntil: null, openingHours: [], banners: [], menuItems: [] }) },
      order: {
        aggregate: async () => null,
        count: async ({ where }: { where: Record<string, unknown> }) => ("customerId" in where ? customerUses : uses),
      },
      orderItem: { groupBy: async () => [] },
      menuVariant: { findMany: async () => [] },
      addon: { findMany: async () => [] },
      promo: { findFirst: async () => promo },
      customer: { findUnique: async () => ({ deletedAt: null, sessionsValidFrom: null }) },
    });
  }
  const token = `Bearer ${issueToken(SECRET, Date.now(), "customer", "c1", 60_000)}`;

  it("réservé aux comptes : pas de remise pour un visiteur sans compte ; client connecté qui ne l'a pas utilisé : remise", async () => {
    const guest = await request(app(0)).get("/api/restaurants/chez-ama").expect(200);
    expect(guest.body.promo).toMatchObject({ perCustomer: 1, maxUsesReached: false, eligible: false });
    const member = await request(app(0)).get("/api/restaurants/chez-ama").set("Authorization", token).expect(200);
    expect(member.body.promo).toMatchObject({ eligible: true });
    const used = await request(app(0, 1)).get("/api/restaurants/chez-ama").set("Authorization", token).expect(200);
    expect(used.body.promo).toMatchObject({ eligible: false });
  });

  it("code épuisé : plus de prix barrés pour personne", async () => {
    const res = await request(app(10)).get("/api/restaurants/chez-ama").set("Authorization", token).expect(200);
    expect(res.body.promo).toMatchObject({ maxUsesReached: true, eligible: false });
  });
});
