import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";

// Page d'un restaurant : sa première bannière image devient la photo de couverture, sinon la photo du premier plat.
describe("couverture de la page restaurant", () => {
  const config = { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: "a".repeat(64) };
  const restaurant = (banners: { id: string; kind: string; url: string }[]) => ({
    id: "r1",
    slug: "table-esther",
    name: "La Table d'Esther",
    address: "Totsi",
    logoUrl: null,
    latitude: 6.17,
    longitude: 1.21,
    zone: null,
    deliveryTimeMin: 20,
    deliveryTimeMax: 40,
    minOrderAmount: 0,
    active: true,
    temporarilyClosed: false,
    closedUntil: null,
    openingHours: null,
    kind: "RESTAURANT",
    shopCategory: null,
    banners: banners.map((b) => ({ posterUrl: null, title: "", menuItemId: null, ...b })),
    menuItems: [{ id: "m1", category: "Plats", name: "Poisson frit", description: "", price: 3000, imageUrl: "https://zedeka.tg/plat.webp", imageUrls: [], options: null, stock: null, variants: [], addons: [] }],
  });
  const prisma = (r: unknown) =>
    ({
      restaurant: { findFirst: async () => r },
      order: { aggregate: async () => ({ _avg: { restaurantRating: null }, _count: { restaurantRating: 0 } }) },
      promo: { findFirst: async () => null },
      menuVariant: { findMany: async () => [] },
      addon: { findMany: async () => [] },
    }) as unknown as PrismaClient;

  it("prend la première bannière image", async () => {
    const app = createApp(
      prisma(restaurant([{ id: "v", kind: "VIDEO", url: "https://zedeka.tg/v.mp4" }, { id: "b", kind: "IMAGE", url: "https://zedeka.tg/banniere.webp" }])),
      config,
    );
    const res = await request(app).get("/api/restaurants/table-esther").expect(200);
    expect(res.body.coverUrl).toBe("https://zedeka.tg/banniere.webp");
  });

  it("sans bannière, garde la photo du premier plat", async () => {
    const app = createApp(prisma(restaurant([])), config);
    const res = await request(app).get("/api/restaurants/table-esther").expect(200);
    expect(res.body.coverUrl).toBe("https://zedeka.tg/plat.webp");
  });
});
