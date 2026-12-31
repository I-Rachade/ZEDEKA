import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { createFront } from "./front.js";
import { realDb } from "./testing/realDb.js";

// Migration vers Hono, groupe 4 : création d'une commande de repas et d'un colis (src/front.ts).
// La même commande est envoyée à Express et à Hono, chacun sur sa propre base remplie à l'identique : mêmes statuts,
// mêmes corps (codes de commande et clés tirés au hasard mis de côté) et mêmes lignes créées dans la base.

const ORIGIN = "https://zedeka.test";
const SECRET = "secret-de-test-assez-long-pour-les-jetons";

type Side = { prisma: PrismaClient; send: (path: string, init?: { body?: string; headers?: Record<string, string> }) => Promise<{ status: number; text: string; headers: Record<string, string> }> };

async function seed(prisma: PrismaClient) {
  await prisma.zone.create({ data: { id: "z-be", name: "Bè", latitude: 6.13, longitude: 1.24, deliveryFee: 700 } });
  await prisma.restaurant.create({ data: { id: "r1", slug: "akif", name: "Akif", phone: "+22890000000", address: "Bè", zoneId: "z-be", latitude: 6.135, longitude: 1.245 } as never });
  await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Chawarmas", name: "Chawarma poulet", price: 2500 } as never });
  await prisma.customer.create({ data: { id: "c1", phone: "+22890111111", name: "Ama" } as never });
  await prisma.promo.create({ data: { id: "p-akif", code: "AKIF15", title: "Akif", kind: "PERCENT", value: 15, active: true, restaurantId: "r1", perCustomer: 1 } as never });
}

async function express(): Promise<Side> {
  const prisma = await realDb();
  await seed(prisma);
  const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", adminSecret: SECRET, roadPricing: false });
  return {
    prisma,
    send: async (path, init = {}) => {
      let r = request(app).post(path);
      for (const [k, v] of Object.entries({ "content-type": "application/json", ...init.headers })) r = r.set(k, v);
      const res = await (init.body !== undefined ? r.send(init.body) : r);
      return { status: res.status, text: res.text, headers: res.headers as Record<string, string> };
    },
  };
}

async function hono(fallback = (req: Request) => new Response(`express ${req.method} ${new URL(req.url).pathname}`, { status: 299 })): Promise<Side> {
  const prisma = await realDb();
  await seed(prisma);
  const front = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", secret: SECRET, fallback });
  return {
    prisma,
    send: async (path, init = {}) => {
      const res = await front.request(`http://api.test${path}`, { method: "POST", headers: { "content-type": "application/json", ...init.headers }, body: init.body });
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k] = v));
      return { status: res.status, text: await res.text(), headers };
    },
  };
}

// Code de commande, clé de reçu et lien WhatsApp (qui contient le code) : tirés au hasard à chaque création.
function stable(text: string) {
  return text
    .replace(/Z[A-Z]-[A-Z0-9]{4}-[A-Z0-9]{4}/g, "ZD-XXXX-XXXX")
    .replace(/"receiptKey":"[^"]*"/g, '"receiptKey":"…"')
    .replace(/"whatsappUrl":"[^"]*"/g, (m) => m.replace(/ZD-XXXX-XXXX|Z[A-Z]-[A-Z0-9]{4}-[A-Z0-9]{4}/g, "ZD-XXXX-XXXX"));
}

async function lastOrder(prisma: PrismaClient) {
  // L'annonce à l'équipe (staffNewOrder) part après la réponse et peut marquer alertedAdminAt : on la laisse finir.
  await new Promise((resolve) => setTimeout(resolve, 30));
  const o = await prisma.order.findFirst({ orderBy: { createdAt: "desc" }, include: { items: true } });
  if (!o) return null;
  const { id: _id, code: _c, createdAt: _ca, updatedAt: _u, termsAcceptedAt: _t, alertedAdminAt, receiptKeyHash, items, ...rest } = o as Record<string, unknown> & { items: Record<string, unknown>[] };
  return { ...rest, alerted: alertedAdminAt !== null, hasReceiptKey: receiptKeyHash !== null, items: items.map(({ id: _i, orderId: _o, ...i }) => i) };
}

const food = { acceptTerms: true, restaurantSlug: "akif", customerName: "Koffi Mensah", customerPhone: "90112233", paymentMethod: "CASH", items: [{ menuItemId: "m1", quantity: 2 }], latitude: 6.14, longitude: 1.25 };

let e: Side;
let h: Side;
beforeEach(async () => {
  [e, h] = await Promise.all([express(), hono()]);
});

async function both(path: string, init: { body?: string; headers?: Record<string, string> } = {}) {
  const [a, b] = [await e.send(path, init), await h.send(path, init)];
  expect(b.status).toBe(a.status);
  expect(stable(b.text)).toBe(stable(a.text));
  return { express: a, hono: b };
}

describe("création d'une commande par Hono", () => {
  it.each([
    ["repas livré, sans compte", food],
    ["repas à emporter", { ...food, fulfillment: "PICKUP", latitude: undefined, longitude: undefined }],
    ["formulaire incomplet", { ...food, customerName: "" }],
    ["conditions non acceptées", { ...food, acceptTerms: false }],
    ["restaurant inconnu", { ...food, restaurantSlug: "inconnu" }],
    ["plat inconnu", { ...food, items: [{ menuItemId: "zzz", quantity: 1 }] }],
    ["code promo inconnu", { ...food, promoCode: "FAUX" }],
    ["code promo réservé aux comptes, sans compte", { ...food, promoCode: "AKIF15" }],
    ["mobile money", { ...food, paymentMethod: "MOBILE_MONEY" }],
    ["sans point de livraison", { ...food, latitude: undefined, longitude: undefined }],
  ])("%s : même réponse et même commande qu'Express", async (_name, body) => {
    const r = await both("/api/orders", { body: JSON.stringify(body) });
    expect(await lastOrder(h.prisma)).toEqual(await lastOrder(e.prisma));
    if (r.hono.status === 201) expect(JSON.parse(r.hono.text).receiptKey).toEqual(expect.any(String));
    if (_name.startsWith("repas")) expect(r.hono.status).toBe(201);
  });

  it("client connecté avec un code promo : même remise, commande rattachée au compte", async () => {
    const headers = { authorization: `Bearer ${issueToken(SECRET, Date.now(), "customer", "c1", 3_600_000)}` };
    const r = await both("/api/orders", { body: JSON.stringify({ ...food, promoCode: "akif15" }), headers });
    expect(r.hono.status).toBe(201);
    expect(JSON.parse(r.hono.text).discount).toBeGreaterThan(0);
    expect(await lastOrder(h.prisma)).toEqual(await lastOrder(e.prisma));
    expect((await lastOrder(h.prisma))?.customerId).toBe("c1");
    // Deuxième utilisation du même code par le même compte : refusée des deux côtés.
    await both("/api/orders", { body: JSON.stringify({ ...food, promoCode: "AKIF15" }), headers });
  });

  it("envoi répété avec la même clé : la commande existante, sans doublon", async () => {
    const body = JSON.stringify({ ...food, clientKey: "k_0123456789abcdef0123456789abcdef0123" });
    await both("/api/orders", { body });
    const again = await both("/api/orders", { body });
    expect(again.hono.status).toBe(200);
    expect(JSON.parse(again.hono.text).duplicate).toBe(true);
    expect(await h.prisma.order.count()).toBe(1);
  });

  it("corps illisible, pas un objet, vide ou trop gros : mêmes refus qu'express.json", async () => {
    await both("/api/orders", { body: "{pas du json" });
    await both("/api/orders", { body: '"texte"' });
    await both("/api/orders", { body: "" });
    const big = await both("/api/orders", { body: JSON.stringify({ ...food, note: "x".repeat(110_000) }) });
    expect(big.hono.status).toBe(413);
  });

  it("autre type de corps : passé tel quel à Express", async () => {
    const r = await h.send("/api/orders", { body: "a=1", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(r.text).toBe("express POST /api/orders");
    const gz = await h.send("/api/parcels", { body: "{}", headers: { "content-encoding": "gzip" } });
    expect(gz.text).toBe("express POST /api/parcels");
    const latin = await h.send("/api/orders", { body: "{}", headers: { "content-type": "application/json; charset=latin1" } });
    expect(latin.text).toBe("express POST /api/orders");
  });

  it("limite des formulaires : 429 comme Express, après la lecture du corps", async () => {
    const full = { limit: async () => ({ success: false }) };
    const app = createApp(e.prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET, limiters: { forms: full } });
    const f = createFront(h.prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, limiters: { forms: full }, fallback: () => new Response(null, { status: 404 }) });
    const a = await request(app).post("/api/orders").set("content-type", "application/json").send(JSON.stringify(food));
    const b = await f.request("http://api.test/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(food) });
    expect(b.status).toBe(429);
    expect(await b.text()).toBe(a.text);
    // Corps illisible : refusé avant la limite, des deux côtés.
    const c = await f.request("http://api.test/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    expect(c.status).toBe(400);
    expect(await h.prisma.order.count()).toBe(0);
  });
});

describe("création d'un colis par Hono", () => {
  const parcel = async (prisma: PrismaClient) => ({
    acceptTerms: true,
    customerName: "Ama Koffi",
    customerPhone: "90 11 22 33",
    paymentMethod: "CASH",
    pickupAddress: "Bè Kpota, près du marché",
    pickupLatitude: 6.135,
    pickupLongitude: 1.245,
    address: "Agoè Assiyéyé, maison jaune",
    latitude: 6.2,
    longitude: 1.2,
    recipientName: "Koffi Mensah",
    recipientPhone: "91 00 00 00",
    parcelCategoryId: (await prisma.parcelCategory.findFirst({ orderBy: { name: "asc" } }))!.id,
    weightKg: 3,
  });

  it("colis valide, grand colis et formulaire incomplet : mêmes réponses et mêmes colis qu'Express", async () => {
    const body = await parcel(e.prisma);
    // Les catégories sont créées par les migrations : même identifiant dans les deux bases.
    expect(body.parcelCategoryId).toBe((await parcel(h.prisma)).parcelCategoryId);
    expect((await both("/api/parcels", { body: JSON.stringify(body) })).hono.status).toBe(201);
    expect(await lastOrder(h.prisma)).toEqual(await lastOrder(e.prisma));
    await both("/api/parcels", { body: JSON.stringify({ ...body, parcelSize: "LARGE" }) });
    await both("/api/parcels", { body: JSON.stringify({ ...body, recipientName: "" }) });
    await both("/api/parcels", { body: JSON.stringify({ ...body, parcelCategoryId: "inconnue" }) });
  });
});
