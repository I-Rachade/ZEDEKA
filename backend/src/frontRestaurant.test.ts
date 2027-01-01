import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Metrics } from "./apiMetrics.js";
import { createApp } from "./app.js";
import { issueToken, readToken } from "./auth.js";
import { createFront } from "./front.js";
import { realDb } from "./testing/realDb.js";

// Migration vers Hono, groupe 7 : lectures de l'espace restaurant (src/front.ts, restaurantPanelReads).
// Même requête posée à Express et à Hono sur la même base : même statut, mêmes en-têtes utiles, même corps.

const ORIGIN = "https://zedeka.test";
const SECRET = "secret-de-test-assez-long-pour-les-jetons";
const HEADERS = ["content-type", "content-length", "cache-control", "etag", "vary", "access-control-allow-origin", "x-content-type-options", "x-frame-options", "referrer-policy", "x-session-ends"];
const PATHS = [
  "/api/restaurant/me",
  "/api/restaurant/pulse",
  "/api/restaurant/orders",
  "/api/restaurant/orders?active=1",
  "/api/restaurant/orders?done=1",
  "/api/restaurant/orders?status=DELIVERED&q=ama",
  "/api/restaurant/orders/counts",
  "/api/restaurant/orders/counts?status=PENDING&type=FOOD",
  "/api/restaurant/my-tables",
  "/api/restaurant/dashboard",
  "/api/restaurant/interests",
  "/api/restaurant/banners",
];
const ROLES = ["gerant", "manageuse", "caissiere", "serveur"];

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
// Nouveau jeton de session : il contient l'heure exacte de la prolongation, on compare sa présence et son sujet.
const pick = (h: Record<string, string>) => ({
  ...Object.fromEntries(HEADERS.filter((k) => h[k] !== undefined).map((k) => [k, h[k]])),
  renewed: h["x-session-token"] ? readToken(h["x-session-token"], SECRET)?.s ?? "invalide" : null,
});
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
  await prisma.restaurant.create({ data: { id: "r1", slug: "akif", name: "Akif", phone: "+22890000000", address: "Bè", zoneId: "z-be", ownerEmail: "gerant@akif.tg", latitude: 6.135, longitude: 1.245, commissionRate: 15 } as never });
  await prisma.restaurant.create({ data: { id: "r2", slug: "autre", name: "Autre", phone: "+22890000009", address: "Bè", zoneId: "z-be", sessionsValidFrom: new Date(Date.now() + 60_000) } as never });
  await prisma.restaurantStaff.createMany({
    data: [
      { id: "s-man", restaurantId: "r1", name: "Afi", email: "afi@akif.tg", passwordHash: "x", role: "MANAGER" },
      { id: "s-cai", restaurantId: "r1", name: "Esi", email: "esi@akif.tg", passwordHash: "x", role: "CASHIER" },
      { id: "s-ser", restaurantId: "r1", name: "Kodjo", email: "kodjo@akif.tg", passwordHash: "x", role: "WAITER" },
      { id: "s-off", restaurantId: "r1", name: "Parti", email: "parti@akif.tg", passwordHash: "x", role: "CASHIER", active: false },
      { id: "s-r2", restaurantId: "r2", name: "Autre", email: "autre@autre.tg", passwordHash: "x", role: "CASHIER" },
    ],
  });
  await prisma.restaurantTable.createMany({ data: [{ restaurantId: "r1", number: 4, token: "t4", waiterId: "s-ser" }, { restaurantId: "r1", number: 7, token: "t7" }] });
  await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Chawarmas", name: "Chawarma poulet", price: 2500 } as never });
  const base = { restaurantId: "r1", zoneId: "z-be", customerName: "Ama", customerPhone: "+22890111111", address: "Bè", paymentMethod: "CASH", subtotal: 2500, deliveryFee: 700, total: 3200, commission: 375 };
  const now = Date.now();
  const orders = [
    { code: "ZD-AAAA-0001", status: "PENDING" },
    { code: "ZD-AAAA-0002", status: "PREPARING", confirmedAt: new Date(now - 20 * 60_000), tableNumber: 4, fulfillment: "PICKUP" },
    { code: "ZD-AAAA-0003", status: "DELIVERED", confirmedAt: new Date(now - 90 * 60_000), readyAt: new Date(now - 70 * 60_000), deliveredAt: new Date(now - 40 * 60_000), restaurantRating: 4 },
    { code: "ZD-AAAA-0004", status: "CANCELLED" },
  ];
  for (const o of orders) {
    const row = await prisma.order.create({ data: { ...base, ...o } as never });
    await prisma.orderItem.create({ data: { orderId: row.id, menuItemId: "m1", name: "Chawarma poulet", unitPrice: 2500, quantity: 1 } });
  }
  await prisma.restaurantBanner.create({ data: { restaurantId: "r1", url: "/media/banniere.jpg", title: "Nouveau" } });
  await prisma.toolInterest.create({ data: { partnerType: "RESTAURANT", partnerId: "r1", partnerName: "Akif", tool: "STOCK" } });
  tokens.gerant = issueToken(SECRET, now, "restaurant", "r1");
  tokens.manageuse = issueToken(SECRET, now, "restaurant", "r1", undefined, "s-man");
  tokens.caissiere = issueToken(SECRET, now, "restaurant", "r1", undefined, "s-cai");
  tokens.serveur = issueToken(SECRET, now, "restaurant", "r1", undefined, "s-ser");
  // Jeton émis il y a 11 h (valable 12 h) : l'écran reçoit une session prolongée.
  tokens.ancien = issueToken(SECRET, now - 11 * 3_600_000, "restaurant", "r1");
  tokens.parti = issueToken(SECRET, now, "restaurant", "r1", undefined, "s-off");
  tokens.mauvaisRestaurant = issueToken(SECRET, now, "restaurant", "r1", undefined, "s-r2");
  tokens.deconnecte = issueToken(SECRET, now, "restaurant", "r2");
  tokens.livreur = issueToken(SECRET, now, "driver", "d1");
  expressApp = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", adminSecret: SECRET });
  front = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", secret: SECRET, fallback: () => new Response("express", { status: 299 }) });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("espace restaurant servi par Hono", () => {
  it.each(PATHS)("%s : même réponse qu'Express pour chaque rôle (droits compris)", async (path) => {
    for (const who of ROLES) await same(path, auth(who));
  });

  it("réponses vraiment remplies, et refus des rôles limités", async () => {
    const pulse = JSON.parse((await same("/api/restaurant/pulse", auth("gerant"))).text);
    expect(pulse.counts).toMatchObject({ PENDING: 1, PREPARING: 1 });
    expect(pulse.pending).toHaveLength(1);
    expect(JSON.parse((await same("/api/restaurant/orders", auth("gerant"))).text)).toHaveLength(4);
    expect(JSON.parse((await same("/api/restaurant/orders/counts", auth("gerant"))).text).ALL).toBe(4);
    expect(JSON.parse((await same("/api/restaurant/my-tables", auth("serveur"))).text).orders).toHaveLength(1);
    expect(JSON.parse((await same("/api/restaurant/me", auth("gerant"))).text)).toMatchObject({ name: "Akif", commissionRate: 15, account: { role: "OWNER" } });
    expect(JSON.parse((await same("/api/restaurant/me", auth("caissiere"))).text).commissionRate).toBeUndefined();
    expect(JSON.parse((await same("/api/restaurant/dashboard", auth("gerant"))).text).rating.count).toBe(1);
    expect((await same("/api/restaurant/dashboard", auth("caissiere"))).status).toBe(403);
    expect((await same("/api/restaurant/orders", auth("serveur"))).status).toBe(403);
  });

  it("session prolongée : même nouveau jeton et même heure de fin qu'Express", async () => {
    const h = await same("/api/restaurant/pulse", auth("ancien"));
    expect(h.headers["x-session-token"]).toBeTruthy();
    expect(h.headers["x-session-ends"]).toBeTruthy();
  });

  it.each(["", "Bearer abc", "parti", "mauvaisRestaurant", "deconnecte", "livreur"])("connexion refusée (%s) : même 401 qu'Express", async (who) => {
    const headers = who === "" ? {} : who.startsWith("Bearer") ? { authorization: who } : auth(who);
    for (const path of ["/api/restaurant/me", "/api/restaurant/pulse"]) expect((await same(path, headers)).status).toBe(401);
  });

  it("304 avec l'ETag d'Express, HEAD, anglais", async () => {
    const first = await viaExpress("/api/restaurant/orders", auth("gerant"));
    expect((await same("/api/restaurant/orders", { ...auth("gerant"), "if-none-match": first.headers.etag })).status).toBe(304);
    // HEAD : refusé aux rôles limités par Express (leurs droits ne citent que GET) ; même chose sous Hono.
    await same("/api/restaurant/me", auth("gerant"), "HEAD");
    await same("/api/restaurant/me", auth("caissiere"), "HEAD");
    await same("/api/restaurant/dashboard", { ...auth("gerant"), "x-lang": "en" });
    await same("/api/restaurant/me", { "x-lang": "en" });
  });

  it("le reste de l'espace restaurant passe à Express", async () => {
    for (const [method, path] of [["GET", "/api/restaurant/orders/x"], ["GET", "/api/restaurant/menu"], ["PATCH", "/api/restaurant/me"], ["GET", "/api/restaurant/realtime"], ["POST", "/api/restaurant/login"], ["GET", "/api/restaurant/me/"]]) {
      expect((await viaHono(path, auth("gerant"), method)).text).toBe("express");
    }
  });

  it("compte les réponses sous le même nom qu'Express, 401 et 403 compris", async () => {
    const rows: string[] = [];
    const metrics = { record: (route: string) => rows.push(route), flush: async () => {}, heartbeat: async () => {}, pending: () => [] } as unknown as Metrics;
    const expressRows: string[] = [];
    const expressMetrics = { ...metrics, record: (route: string) => expressRows.push(route) } as unknown as Metrics;
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET, metrics: expressMetrics, firstRequest: () => false });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics, firstRequest: () => false, fallback: () => new Response(null) });
    for (const [path, headers] of [["/api/restaurant/pulse", auth("gerant")], ["/api/restaurant/pulse", {}], ["/api/restaurant/dashboard", auth("caissiere")], ["/api/restaurant/orders/counts", auth("gerant")]] as const) {
      await request(app).get(path).set(headers);
      await f.request(`http://api.test${path}`, { headers });
    }
    expect(rows).toEqual(expressRows);
    expect(rows).toContain("GET /api/restaurant/dashboard (sans route)");
  });

  it("base en panne après le contrôle : 500 comme Express, avec la session prolongée", async () => {
    const broken = new Proxy(prisma, { get: (t, k) => (k === "restaurantBanner" ? { findMany: async () => Promise.reject(new Error("D1 indisponible")) } : Reflect.get(t, k)) }) as PrismaClient;
    const app = createApp(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET });
    const f = createFront(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, fallback: () => new Response(null) });
    const e = await request(app).get("/api/restaurant/banners").set(auth("ancien"));
    const h = await viaHono("/api/restaurant/banners", auth("ancien"), "GET", f);
    expect(h.status).toBe(500);
    expect({ text: h.text, ends: h.headers["x-session-ends"], renewed: !!h.headers["x-session-token"] }).toEqual({ text: e.text, ends: e.headers["x-session-ends"], renewed: !!e.headers["x-session-token"] });
  });
});
