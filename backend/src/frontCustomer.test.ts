import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Metrics } from "./apiMetrics.js";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { createFront } from "./front.js";
import { realDb } from "./testing/realDb.js";

// Migration vers Hono, groupe 5 : lectures du compte client connecté (src/front.ts, customerAccountReads).
// Même requête posée à Express et à Hono sur la même base : même statut, mêmes en-têtes utiles, même corps.

const ORIGIN = "https://zedeka.test";
const SECRET = "secret-de-test-assez-long-pour-les-jetons";
const HEADERS = ["content-type", "content-length", "cache-control", "etag", "vary", "access-control-allow-origin", "x-content-type-options", "x-frame-options", "referrer-policy"];
const PATHS = [
  "/api/customer/me",
  "/api/customer/interests",
  "/api/customer/referral",
  "/api/customer/addresses",
  "/api/customer/recipients/91000000",
  "/api/customer/recipients/+228%2091%2000%2000%2000",
  "/api/customer/recipients/92000000",
  "/api/customer/recipients/abc",
  "/api/customer/recipients/%C3%A9t%C3%A9",
  "/api/customer/messages",
  "/api/customer/orders",
];

let prisma: PrismaClient;
let expressApp: ReturnType<typeof createApp>;
let front: ReturnType<typeof createFront>;
const tokens: Record<string, string> = {};

async function viaExpress(path: string, headers: Record<string, string> = {}, method = "GET") {
  let r = request(expressApp)[method.toLowerCase() as "get" | "head"](path);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  const res = await r;
  return { status: res.status, headers: res.headers as Record<string, string>, text: res.text ?? "" };
}
async function viaHono(path: string, headers: Record<string, string> = {}, method = "GET", f = front) {
  const res = await f.request(`http://api.test${path}`, { method, headers });
  const out: Record<string, string> = {};
  res.headers.forEach((v, k) => (out[k] = v));
  return { status: res.status, headers: out, text: await res.text() };
}
const pick = (h: Record<string, string>) => Object.fromEntries(HEADERS.filter((k) => h[k] !== undefined).map((k) => [k, h[k]]));
async function same(path: string, headers: Record<string, string> = {}, method = "GET") {
  const e = await viaExpress(path, headers, method);
  const h = await viaHono(path, headers, method);
  expect({ status: h.status, headers: pick(h.headers), text: h.text }).toEqual({ status: e.status, headers: pick(e.headers), text: e.text });
  return h;
}
const auth = (who: string) => ({ authorization: `Bearer ${tokens[who]}` });

beforeAll(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z-be", name: "Bè", latitude: 6.13, longitude: 1.24, deliveryFee: 700 } });
  const r = await prisma.restaurant.create({ data: { slug: "akif", name: "Akif", phone: "+22890000000", address: "Bè", zoneId: "z-be", logoUrl: "/media/akif.png" } as never });
  const ama = await prisma.customer.create({ data: { id: "c-ama", phone: "+22890111111", name: "Ama", email: "ama@exemple.tg", referralCode: "AMA123" } as never });
  await prisma.customer.create({ data: { id: "c-yao", phone: "+22890222222", name: "Yao", referredById: ama.id } as never });
  await prisma.customer.create({ data: { id: "c-parti", phone: "supprime:c-parti", deletedAt: new Date() } as never });
  await prisma.customerAddress.createMany({
    data: [
      { customerId: ama.id, label: "Maison", quarter: "Bè Kpota", landmark: "Portail bleu près du marché", latitude: 6.13, longitude: 1.24, zoneId: "z-be" },
      { customerId: ama.id, label: "Bureau", quarter: "Bè Plage", landmark: "En face de la pharmacie", zoneId: "z-be" },
    ],
  });
  await prisma.driver.create({ data: { id: "d1", name: "Kofi Mensah", phone: "+22890000001", plate: "TG-1234", vehicle: "MOTO" } as never });
  const food = await prisma.order.create({
    data: { code: "ZD-AAAA-BBBB", restaurantId: r.id, zoneId: "z-be", customerId: ama.id, driverId: "d1", status: "PICKED_UP", customerName: "Ama", customerPhone: "+22890111111", address: "Bè", paymentMethod: "CASH", subtotal: 5000, deliveryFee: 700, total: 5700, distanceKm: 2.4 } as never,
  });
  await prisma.menuItem.createMany({ data: [{ id: "m1", restaurantId: r.id, category: "Chawarmas", name: "Chawarma poulet", price: 2500 }, { id: "m2", restaurantId: r.id, category: "Boissons", name: "Jus de bissap", price: 500 }] as never });
  await prisma.orderItem.createMany({
    data: [
      { orderId: food.id, menuItemId: "m1", name: "Chawarma poulet", unitPrice: 3000, quantity: 2, addons: [{ name: "Frites", price: 500 }] },
      { orderId: food.id, menuItemId: "m2", name: "Jus de bissap", unitPrice: 500, quantity: 1 },
    ],
  });
  await prisma.chatMessage.create({ data: { orderId: food.id, sender: "DRIVER", driverId: "d1", body: "J'arrive dans 5 minutes" } });
  await prisma.order.create({
    data: { code: "ZC-EEEE-FFFF", type: "PARCEL", zoneId: "z-be", customerId: ama.id, status: "DELIVERED", deliveredAt: new Date("2026-12-20T10:00:00Z"), customerName: "Ama", customerPhone: "+22890111111", recipientName: "Koffi", recipientPhone: "91 00 00 00", address: "Agoè, maison jaune", latitude: 6.2, longitude: 1.2, paymentMethod: "CASH", subtotal: 1500, deliveryFee: 0, total: 1500, createdAt: new Date("2026-12-20T09:00:00Z") } as never,
  });
  await prisma.toolInterest.create({ data: { partnerType: "CUSTOMER", partnerId: ama.id, partnerName: "Ama", tool: "WALLET" } });
  tokens.ama = issueToken(SECRET, Date.now(), "customer", ama.id, 3_600_000);
  tokens.yao = issueToken(SECRET, Date.now(), "customer", "c-yao", 3_600_000);
  tokens.parti = issueToken(SECRET, Date.now(), "customer", "c-parti", 3_600_000);
  tokens.inconnu = issueToken(SECRET, Date.now(), "customer", "c-inconnu", 3_600_000);
  tokens.livreur = issueToken(SECRET, Date.now(), "driver", "d1", 3_600_000);
  expressApp = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", adminSecret: SECRET });
  front = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", secret: SECRET, fallback: () => new Response("express", { status: 299 }) });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("compte client servi par Hono", () => {
  it.each(PATHS)("%s : même réponse qu'Express pour le client connecté", async (path) => {
    await same(path, auth("ama"));
    await same(path, auth("yao"));
  });

  it("réponses vraiment remplies", async () => {
    const me = JSON.parse((await same("/api/customer/me", auth("ama"))).text);
    expect(me).toMatchObject({ name: "Ama", hasPin: false });
    expect(me.addresses).toHaveLength(2);
    const orders = JSON.parse((await same("/api/customer/orders", auth("ama"))).text);
    expect(orders.map((o: { code: string }) => o.code)).toEqual(["ZD-AAAA-BBBB", "ZC-EEEE-FFFF"]);
    expect(orders[0].items[0].addons).toEqual(["Frites"]);
    expect(JSON.parse((await same("/api/customer/recipients/91000000", auth("ama"))).text)).toMatchObject({ recipientName: "Koffi", address: "Agoè, maison jaune" });
    expect(JSON.parse((await same("/api/customer/messages", auth("ama"))).text)).not.toEqual([]);
    expect(JSON.parse((await same("/api/customer/referral", auth("ama"))).text)).toMatchObject({ code: "AMA123" });
    expect(JSON.parse((await same("/api/customer/interests", auth("ama"))).text).tools).toContain("WALLET");
  });

  it.each(["", "Bearer abc", "parti", "inconnu", "livreur"])("connexion refusée (%s) : même 401 qu'Express", async (who) => {
    const headers = who === "" ? {} : who.startsWith("Bearer") ? { authorization: who } : auth(who);
    for (const path of ["/api/customer/me", "/api/customer/orders", "/api/customer/recipients/91000000"]) expect((await same(path, headers)).status).toBe(401);
  });

  it("304 avec l'ETag d'Express, HEAD, anglais", async () => {
    const first = await viaExpress("/api/customer/orders", auth("ama"));
    expect((await same("/api/customer/orders", { ...auth("ama"), "if-none-match": first.headers.etag })).status).toBe(304);
    await same("/api/customer/me", auth("ama"), "HEAD");
    await same("/api/customer/orders", { ...auth("ama"), "x-lang": "en" });
    await same("/api/customer/me", { "x-lang": "en" });
  });

  it("le reste du compte client passe à Express", async () => {
    for (const [method, path] of [["GET", "/api/customer/recipients/%E0%A4%A"], ["GET", "/api/orders/%E0%A4%A"], ["GET", "/api/restaurants/%E0%A4%A"], ["GET", "/api/customer/me/"], ["PATCH", "/api/customer/me"], ["GET", "/api/customer/loyalty"], ["POST", "/api/customer/addresses"], ["GET", "/api/customer/recipients"]]) {
      expect((await viaHono(path, auth("ama"), method)).text).toBe("express");
    }
  });

  it("compte les réponses sous le même nom qu'Express, 401 compris", async () => {
    const rows: string[] = [];
    const metrics = { record: (route: string) => rows.push(route), flush: async () => {}, heartbeat: async () => {}, pending: () => [] } as unknown as Metrics;
    const expressRows: string[] = [];
    const expressMetrics = { ...metrics, record: (route: string) => expressRows.push(route) } as unknown as Metrics;
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET, metrics: expressMetrics, firstRequest: () => false });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics, firstRequest: () => false, fallback: () => new Response(null) });
    for (const [path, headers] of [["/api/customer/me", auth("ama")], ["/api/customer/me", {}], ["/api/customer/recipients/91000000", auth("ama")], ["/api/customer/recipients/91000000", auth("parti")]] as const) {
      await request(app).get(path).set(headers);
      await f.request(`http://api.test${path}`, { headers });
    }
    expect(rows).toEqual(expressRows);
    expect(rows).toContain("GET /api/customer/recipients (sans route)");
  });

  it("base en panne : 500 « Erreur interne » comme Express", async () => {
    const broken = new Proxy(prisma, { get: (t, k) => (k === "customer" ? { findUnique: async () => Promise.reject(new Error("D1 indisponible")) } : Reflect.get(t, k)) }) as PrismaClient;
    const app = createApp(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET });
    const f = createFront(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, fallback: () => new Response(null) });
    const e = await request(app).get("/api/customer/orders").set(auth("ama"));
    const h = await viaHono("/api/customer/orders", auth("ama"), "GET", f);
    expect(h.status).toBe(500);
    expect(h.text).toBe(e.text);
  });
});
