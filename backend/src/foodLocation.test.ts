import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { locationLink } from "./locationRequest.js";

// Repas livré à un point (position, carte, lien Google Maps, ou position partagée par la personne livrée),
// au km depuis le restaurant : 500 FCFA minimum, 150 FCFA/km (un peu moins cher que les colis).
const zoneList = [
  { id: "z-adidogome", name: "Adidogomé", latitude: 6.15, longitude: 1.2, active: true, deliveryFee: 1500 },
  { id: "z-be", name: "Bè", latitude: 6.13, longitude: 1.24, active: true, deliveryFee: 1000 },
];
const restaurant = {
  id: "r1",
  slug: "chez-ama",
  name: "Chez Ama",
  active: true,
  zoneId: "z-be",
  latitude: 6.1319,
  longitude: 1.2386,
  commissionRate: 0,
  minOrderAmount: 0,
  temporarilyClosed: false,
  closedUntil: null,
  openingHours: [],
};

function db(settings: Record<string, unknown> = {}, restaurantOverrides: Record<string, unknown> = {}, zones = zoneList, appOptions: Record<string, unknown> = {}) {
  const resto = { ...restaurant, ...restaurantOverrides };
  const state = { orders: [] as Record<string, unknown>[], requests: [] as Record<string, unknown>[] };
  const match = (r: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => (k === "expiresAt" ? (r.expiresAt as Date) > (v as { gt: Date }).gt : r[k] === v));
  const prisma = {
    settings: { findFirst: async () => ({ id: 1, foodMinFee: 500, foodPerKmFee: 150, foodMaxFee: 0, mobileMoneyEnabled: false, ...settings }) },
    restaurant: { findFirst: async () => resto, findMany: async () => [] },
    zone: {
      findMany: async ({ where }: { where: { id?: { in?: string[] } } }) => (where.id?.in ? zones.filter((z) => where.id!.in!.includes(z.id)) : zones),
      findUnique: async ({ where }: { where: { id: string } }) => zones.find((z) => z.id === where.id) ?? null,
      findFirst: async () => zones[0] ?? null,
    },
    menuItem: { findMany: async () => [{ id: "m1", name: "Riz sauce", price: 2000, variants: [], addons: [] }] },
    locationRequest: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const r = { id: `lr${state.requests.length + 1}`, status: "PENDING", orderId: null, order: null, latitude: null, longitude: null, landmark: null, ...data };
        state.requests.push(r);
        return r;
      },
      findUnique: async ({ where }: { where: Record<string, unknown> }) => state.requests.find((r) => match(r, where)) ?? null,
      findFirst: async ({ where }: { where: Record<string, unknown> }) => state.requests.find((r) => match(r, where)) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(state.requests.find((x) => x.id === where.id)!, data),
    },
    customer: { findUnique: async () => ({ deletedAt: null, sessionsValidFrom: null }) },
    order: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const o = { id: `o${state.orders.length + 1}`, ...data };
        state.orders.push(o);
        return o;
      },
    },
  } as unknown as PrismaClient;
  return { app: createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", ...appOptions }), state };
}

const order = { acceptTerms: true, restaurantSlug: "chez-ama", customerName: "Koffi Mensah", customerPhone: "90112233", paymentMethod: "CASH", items: [{ menuItemId: "m1", quantity: 1 }] };

describe("adresse de livraison des repas", () => {
  it("mobile money refusé à la caisse sans fournisseur de paiement, même si le réglage est ouvert (audit 14/12/2026)", async () => {
    const off = db({ mobileMoneyEnabled: true, zedekaWhatsapp: "" }, {}, zoneList, { payments: null });
    const res = await request(off.app).post("/api/orders").send({ ...order, paymentMethod: "MOBILE_MONEY", latitude: 6.1475, longitude: 1.2125 }).expect(400);
    expect(res.body.error).toMatch(/mobile money/);
    expect(off.state.orders).toHaveLength(0);
    expect((await request(off.app).get("/api/policies").expect(200)).body.mobileMoneyEnabled).toBe(false);
  });

  it("prend le point de livraison, en déduit la zone et le prix au km depuis le restaurant", async () => {
    const { app, state } = db();
    const res = await request(app).post("/api/orders").send({ ...order, latitude: 6.1475, longitude: 1.2125 }).expect(201);
    // 3,4 km × 150 = 510, arrondi à 550.
    expect(res.body.total).toBe(2550);
    expect(state.orders[0]).toMatchObject({ zoneId: "z-adidogome", distanceKm: 3.4, deliveryFee: 550, locationSource: "SENDER", address: "Position sur la carte" });
    expect(state.orders[0].termsAcceptedAt).toBeInstanceOf(Date);
  });

  it("plus de prix par zone : un ancien réglage « par zone » suit la grille, selon la distance", async () => {
    const { app, state } = db({ foodPricingMode: "ZONE" });
    const res = await request(app).post("/api/orders").send({ ...order, latitude: 6.1475, longitude: 1.2125 }).expect(201);
    // 3,4 km : 1re tranche de la grille (500 F), le prix de la zone (1 500 F) est ignoré.
    expect(res.body.total).toBe(2500);
    expect(state.orders[0]).toMatchObject({ zoneId: "z-adidogome", distanceKm: 3.4, deliveryFee: 500 });
  });

  it("livraison offerte refusée sur une commande facturée à l'entreprise (audit du 15 décembre 2026)", async () => {
    const secret = "b".repeat(64);
    const { app, state } = db({}, {}, zoneList, { adminPassword: "un-mot-de-passe-solide", adminSecret: secret });
    const token = issueToken(secret, Date.now(), "customer", "c1", 60_000);
    const res = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ ...order, latitude: 6.1475, longitude: 1.2125, useFreeDelivery: true, companyId: "co1" })
      .expect(400);
    expect(res.body.error).toBe("La livraison offerte ne vaut pas pour une commande facturée à l'entreprise");
    expect(state.orders).toHaveLength(0);
  });

  // Audit du 15 décembre 2026 : distance maximale des Réglages (foodMaxKm).
  it("refuse la livraison d'un repas au-delà de la distance maximale, avec un message clair", async () => {
    const { app, state } = db({ foodMaxKm: 3 });
    const res = await request(app).post("/api/orders").send({ ...order, latitude: 6.1475, longitude: 1.2125 }).expect(400);
    expect(res.body.error).toMatch(/^Trop loin pour la livraison : ce restaurant livre jusqu'à 3 km, vous êtes à 3,4 km/);
    expect(state.orders).toHaveLength(0);
    const fee = await request(app).get("/api/restaurants/chez-ama/delivery-fee?latitude=6.1475&longitude=1.2125").expect(200);
    expect(fee.body).toMatchObject({ tooFar: true, maxKm: 3 });
    // Assez proche : acceptée.
    await request(db({ foodMaxKm: 5 }).app).post("/api/orders").send({ ...order, latitude: 6.1475, longitude: 1.2125 }).expect(201);
  });

  it("donne à l'avance les frais exacts jusqu'à la position du client (page du restaurant, caisse)", async () => {
    const { app } = db();
    const res = await request(app).get("/api/restaurants/chez-ama/delivery-fee?latitude=6.1475&longitude=1.2125").expect(200);
    expect(res.body).toEqual({ distanceKm: 3.4, deliveryFee: 550, tooFar: false, maxKm: null });
    await request(app).get("/api/restaurants/chez-ama/delivery-fee").expect(400);
  });

  it("refuse une commande sans les conditions acceptées", async () => {
    const { app, state } = db();
    const { acceptTerms: _, ...withoutTerms } = order;
    const res = await request(app).post("/api/orders").send({ ...withoutTerms, latitude: 6.1475, longitude: 1.2125 }).expect(400);
    expect(res.body.error).toContain("Acceptez les conditions");
    expect(state.orders).toHaveLength(0);
  });

  it("garde le repère écrit, facultatif", async () => {
    const { app, state } = db();
    await request(app).post("/api/orders").send({ ...order, latitude: 6.1475, longitude: 1.2125, address: "portail vert" }).expect(201);
    expect(state.orders[0]).toMatchObject({ address: "portail vert" });
  });

  it("refuse une livraison sans point de livraison", async () => {
    const { app } = db();
    const res = await request(app).post("/api/orders").send({ ...order, address: "Tokoin" }).expect(400);
    expect(res.body.error).toContain("point de livraison");
  });

  it("accepte encore zone et adresse écrite des anciens écrans, sans position : le minimum (pas de centre de zone)", async () => {
    const { app, state } = db();
    await request(app).post("/api/orders").send({ ...order, zoneId: "z-adidogome", address: "Adidogomé, près du rond-point" }).expect(201);
    expect(state.orders[0]).toMatchObject({ zoneId: "z-adidogome", deliveryFee: 500, latitude: null });
  });

  it("à emporter : ni point ni frais, zone du restaurant", async () => {
    const { app, state } = db();
    await request(app).post("/api/orders").send({ ...order, fulfillment: "PICKUP" }).expect(201);
    expect(state.orders[0]).toMatchObject({ zoneId: "z-be", deliveryFee: 0, address: "À emporter chez Chez Ama" });
  });

  it("à emporter : accepté même si le restaurant n'a pas de zone active", async () => {
    const { app, state } = db({}, { zoneId: null, latitude: null, longitude: null });
    const res = await request(app).post("/api/orders").send({ ...order, fulfillment: "PICKUP" }).expect(201);
    expect(res.body.error).toBeUndefined();
    expect(state.orders[0]).toMatchObject({ zoneId: "z-adidogome", deliveryFee: 0 });
  });

  it("livraison : refuse toujours sans zone", async () => {
    const { app } = db({}, { zoneId: null, latitude: null, longitude: null }, []);
    const res = await request(app).post("/api/orders").send({ ...order, zoneId: "inconnue", address: "Tokoin, près du marché" }).expect(400);
    expect(res.body.error).toBe("Zone de livraison inconnue");
  });

  it("pour quelqu'un d'autre : lien de repas, position partagée, puis commande", async () => {
    const { app, state } = db();
    const { body } = await request(app).post("/api/location-requests").send({ senderName: "Koffi Mensah", recipientName: "Ama", kind: "FOOD" }).expect(201);
    expect(body.text).toContain("Koffi vous fait livrer un repas");
    const token = body.url.split("/").pop();
    expect((await request(app).get(`/api/position/${token}`).expect(200)).body.kind).toBe("FOOD");

    // Pas encore de réponse : le repas n'attend pas, la commande est refusée.
    const early = await request(app).post("/api/orders").send({ ...order, locationRequestKey: body.pollKey }).expect(400);
    expect(early.body.error).toContain("pas encore été partagée");

    await request(app).post(`/api/position/${token}`).send({ latitude: 6.1475, longitude: 1.2125, landmark: "portail vert", consent: true }).expect(200);
    await request(app).post("/api/orders").send({ ...order, locationRequestKey: body.pollKey }).expect(201);
    expect(state.orders[0]).toMatchObject({ latitude: 6.1475, longitude: 1.2125, locationSource: "RECIPIENT", deliveryFee: 550, address: "Repère : portail vert" });
    expect(state.requests[0]).toMatchObject({ orderId: "o1", kind: "FOOD" });
  });

  it("refuse une clé de demande inconnue", async () => {
    const { app } = db();
    await request(app).post("/api/orders").send({ ...order, locationRequestKey: "x".repeat(22) }).expect(400);
  });
});

describe("message du lien", () => {
  it("parle d'un repas ou d'un colis", () => {
    const later = new Date(Date.now() + 3600_000);
    expect(locationLink("https://z.tg", "T".repeat(22), { customerName: "Koffi", recipientName: null, kind: "FOOD" }, later).text).toContain("vous fait livrer un repas");
    expect(locationLink("https://z.tg", "T".repeat(22), { customerName: "Koffi", recipientName: null }, later).text).toContain("vous envoie un colis");
  });
});

describe("recherche de lieu sur la carte", () => {
  it("lit un lien Google Maps sans appeler la recherche", async () => {
    const { searchPlaces } = await import("./places.js");
    const fetcher = async () => {
      throw new Error("pas d'appel");
    };
    expect(await searchPlaces("https://www.google.com/maps/@6.1475,1.2125,17z", fetcher)).toMatchObject([{ latitude: 6.1475, longitude: 1.2125 }]);
  });
  it("cherche le nom du lieu quand le lien partagé n'a pas de coordonnées", async () => {
    const { searchPlaces } = await import("./places.js");
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      if (url.startsWith("https://share.google/")) return new Response(null, { status: 302, headers: { location: "https://www.google.com/search?q=Lyc%C3%A9e+de+Tokoin" } });
      if (url.startsWith("https://www.google.com/")) return new Response("<html></html>", { status: 200 });
      return new Response(JSON.stringify([{ lat: "6.15", lon: "1.22", name: "Lycée de Tokoin", display_name: "Lycée de Tokoin, Tokoin, Lomé, Togo" }]));
    };
    const r = await searchPlaces("https://share.google/hgXM75iY", fetcher);
    expect(calls.at(-1)).toContain("nominatim.openstreetmap.org");
    expect(calls.at(-1)).toContain("Lyc%C3%A9e+de+Tokoin");
    expect(r).toMatchObject([{ latitude: 6.15, longitude: 1.22, name: "Lycée de Tokoin" }]);
  });
  it("lien court de l'appli Maps (…/maps?q=Nom,+adresse&ftid=…) : lit le plus code de l'adresse", async () => {
    const { searchPlaces } = await import("./places.js");
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      return new Response(null, {
        status: 302,
        headers: { location: "https://maps.google.com?q=Akif+Fast+Food,+4635%2BX2,+Lom%C3%A9&ftid=0x1023e1:0x5f2a&entry=gps&g_st=ac" },
      });
    };
    const r = await searchPlaces("https://maps.app.goo.gl/F8kRhAbC?g_st=ac", fetcher);
    expect(calls).toEqual(["https://maps.app.goo.gl/F8kRhAbC?g_st=ac"]);
    expect(r[0].latitude).toBeCloseTo(6.105, 2);
    expect(r[0].longitude).toBeCloseTo(1.211, 2);
  });
  it("lien court sans plus code ni position : cherche le nom seul quand « nom, adresse » n'est pas trouvé", async () => {
    const { searchPlaces } = await import("./places.js");
    const searched: string[] = [];
    const fetcher = async (url: string) => {
      if (url.startsWith("https://maps.app.goo.gl/"))
        return new Response(null, { status: 302, headers: { location: "https://maps.google.com?q=Pharmacie+du+Golfe,+Boulevard+du+13+Janvier,+Lom%C3%A9&ftid=0x1:0x2&g_st=ac" } });
      if (url.startsWith("https://maps.google.com/") || url.startsWith("https://www.google.com/")) return new Response("<html></html>", { status: 200 });
      const q = new URL(url).searchParams.get("q") ?? "";
      searched.push(q);
      return new Response(JSON.stringify(q === "Pharmacie du Golfe" ? [{ lat: "6.13", lon: "1.22", name: "Pharmacie du Golfe", display_name: "Pharmacie du Golfe, Lomé, Togo" }] : []));
    };
    const r = await searchPlaces("https://maps.app.goo.gl/XyZ?g_st=ac", fetcher);
    expect(searched).toEqual(["Pharmacie du Golfe, Boulevard du 13 Janvier, Lomé", "Pharmacie du Golfe"]);
    expect(r).toMatchObject([{ latitude: 6.13, longitude: 1.22 }]);
  });
  it("lit un plus code tapé dans la recherche", async () => {
    const { searchPlaces } = await import("./places.js");
    const fetcher = async () => {
      throw new Error("pas d'appel");
    };
    expect(await searchPlaces("4635+X2 Lomé", fetcher)).toMatchObject([{ name: "Plus code" }]);
  });
  it("cherche un nom au Togo et garde nom et quartier", async () => {
    const { searchPlaces } = await import("./places.js");
    let called = "";
    const fetcher = async (url: string) => {
      called = url;
      return new Response(JSON.stringify([{ lat: "6.17", lon: "1.21", name: "Marché d'Agoè", display_name: "Marché d'Agoè, Agoè, Lomé, Golfe, Togo" }]));
    };
    const r = await searchPlaces("marché agoè", fetcher);
    expect(called).toContain("nominatim.openstreetmap.org");
    expect(called).toContain("countrycodes=tg");
    expect(r).toEqual([{ latitude: 6.17, longitude: 1.21, name: "Marché d'Agoè", detail: "Agoè, Lomé, Golfe" }]);
  });
});
