import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COLD_PREFIX, firstRequestFlag, type Metrics } from "./apiMetrics.js";
import { createApp } from "./app.js";
import { createFront, weakEtag } from "./front.js";
import { realDb } from "./testing/realDb.js";
import { issueToken } from "./auth.js";
import { newReceiptKey } from "./receipt.js";
import { readLiveTicket } from "./live.js";

// Migration d'Express vers Hono (src/front.ts) : chaque route servie par Hono doit répondre comme Express.
// Ce test pose la même requête aux deux et compare statut, en-têtes utiles et corps.

const ORIGIN = "https://zedeka.test";
const SECRET = "secret-de-test-assez-long-pour-les-jetons";
const ROUTES = [
  "/api/health",
  "/api/zones",
  "/api/policies",
  "/api/parcel-categories",
  "/api/promos",
  // Groupe 2 : restaurants.
  "/api/restaurants",
  "/api/restaurants?zoneId=z-be",
  "/api/restaurants?q=chawarma",
  "/api/restaurants?q=AKIF&zoneId=z-ago",
  "/api/restaurants?latitude=6.14&longitude=1.25",
  "/api/restaurants?latitude=abc&longitude=1.25",
  "/api/restaurants?q=a&q=b",
  "/api/restaurants/akif",
  "/api/restaurants/akif?surPlace=1",
  "/api/restaurants/inconnu",
  "/api/restaurants/akif/delivery-fee?latitude=6.14&longitude=1.25",
  "/api/restaurants/akif/delivery-fee",
  "/api/restaurants/inconnu/delivery-fee?latitude=6.14&longitude=1.25",
  // Groupe 3 : suivi d'une commande.
  "/api/orders/summaries?codes=ZD-AAAA-BBBB,zd-cccc-dddd,ZD-INCO-NNUE",
  "/api/orders/summaries",
  "/api/orders/ZD-AAAA-BBBB",
  "/api/orders/zd-cccc-dddd",
  "/api/orders/ZD-INCO-NNUE",
  "/api/orders/ZD-AAAA-BBBB/realtime",
  "/api/orders/ZD-INCO-NNUE/realtime",
  "/api/orders/ZD-AAAA-BBBB/details",
  "/api/orders/ZD-CCCC-DDDD/details",
  "/api/orders/ZD-INCO-NNUE/details",
  "/api/orders/ZD-AAAA-BBBB/live",
  "/api/orders/ZD-CCCC-DDDD/live",
  "/api/orders/COURT/live",
  "/api/orders/ZD-AAAA-BBBB/receipt",
  "/api/orders/ZD-CCCC-DDDD/receipt",
  "/api/orders/ZD-INCO-NNUE/receipt",
];
// En-têtes dont un client dépend (cache, CORS, sécurité, type) ; Date, Connection, etc. varient forcément.
const HEADERS = ["content-type", "content-length", "cache-control", "etag", "vary", "access-control-allow-origin", "x-content-type-options", "x-frame-options", "referrer-policy"];

let prisma: PrismaClient;
let expressApp: ReturnType<typeof createApp>;
let customerToken = "";
let receiptKey = "";

function recorder() {
  const rows: { route: string; status: number }[] = [];
  const metrics = { record: (route: string, status: number) => rows.push({ route, status }), flush: async () => {}, heartbeat: async () => {}, pending: () => [] } as unknown as Metrics;
  return { rows, metrics };
}

async function viaExpress(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  let r = request(expressApp)[(init.method ?? "GET").toLowerCase() as "get" | "head"](path);
  for (const [k, v] of Object.entries(init.headers ?? {})) r = r.set(k, v);
  const res = await r;
  return { status: res.status, headers: res.headers as Record<string, string>, text: res.text ?? "" };
}

async function viaHono(front: ReturnType<typeof createFront>, path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  const res = await front.request(`http://api.test${path}`, { method: init.method ?? "GET", headers: init.headers });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k] = v));
  return { status: res.status, headers, text: await res.text() };
}

// Le ticket temps réel porte son heure d'expiration à la milliseconde : deux appels ne le donnent jamais pareil.
// Il est remplacé (même longueur) avant la comparaison, et l'ETag qui en dépend est ignoré ; sa validité est testée à part.
const stable = (text: string) => text.replace(/"ticket":"([^"]*)"/, (_m, t: string) => `"ticket":"${"x".repeat(t.length)}"`);
let ignoreEtag = false;
function pick(headers: Record<string, string>) {
  return Object.fromEntries(HEADERS.filter((h) => headers[h] !== undefined && !(ignoreEtag && h === "etag")).map((h) => [h, headers[h]]));
}

beforeAll(async () => {
  prisma = await realDb();
  await prisma.zone.createMany({
    data: [
      { id: "z-be", name: "Bè", latitude: 6.13, longitude: 1.24, deliveryFee: 700 },
      { id: "z-ago", name: "Agoè", latitude: 6.2, longitude: 1.2, deliveryFee: 1000 },
      { id: "z-off", name: "Fermée", deliveryFee: 500, active: false },
    ],
  });
  const r = await prisma.restaurant.create({ data: { slug: "akif", name: "Akif", phone: "+22890000000", address: "Bè", zoneId: "z-be", latitude: 6.135, longitude: 1.245 } as never });
  await prisma.menuItem.createMany({
    data: [
      { restaurantId: r.id, category: "Chawarmas", name: "Chawarma poulet", price: 2500 },
      { restaurantId: r.id, category: "Burgers", name: "Hamburger", price: 3000, imageUrl: "/media/burger.jpg" },
      { restaurantId: r.id, category: "Boissons", name: "Vin rouge", price: 6000, onSiteOnly: true },
    ] as never,
  });
  const customer = await prisma.customer.create({ data: { phone: "+22890111111", name: "Ama" } as never });
  customerToken = issueToken(SECRET, Date.now(), "customer", customer.id, 3_600_000);
  await prisma.driver.create({ data: { id: "d1", name: "Kofi Mensah", phone: "+22890000001", plate: "TG-1234", vehicle: "MOTO", lastLatitude: 6.14, lastLongitude: 1.24, lastLocationAt: new Date() } as never });
  // Commande d'un client connecté, en route avec un livreur.
  await prisma.order.create({
    data: { code: "ZD-AAAA-BBBB", restaurantId: r.id, zoneId: "z-be", customerId: customer.id, driverId: "d1", status: "PICKED_UP", customerName: "Ama Koffi", customerPhone: "+22890111111", address: "Bè, derrière la pharmacie", latitude: 6.1312345, longitude: 1.2398765, paymentMethod: "CASH", subtotal: 2500, deliveryFee: 700, total: 3200, deliveryCode: "4821" } as never,
  });
  // Commande sans compte, gardée par la clé de reçu de l'appareil.
  const key = newReceiptKey();
  receiptKey = key.key;
  await prisma.order.create({
    data: { code: "ZD-CCCC-DDDD", restaurantId: r.id, zoneId: "z-be", receiptKeyHash: key.hash, customerName: "Yao", customerPhone: "+22890222222", address: "Agoè", paymentMethod: "CASH", subtotal: 3000, deliveryFee: 1000, total: 4000 } as never,
  });
  await prisma.promo.create({ data: { code: "BIENVENUE", title: "Bienvenue", kind: "PERCENT", value: 10, showOnHome: true, active: true } as never });
  await prisma.promo.create({ data: { code: "AKIF15", title: "Akif", kind: "PERCENT", value: 15, showOnHome: true, active: true, restaurantId: r.id, perCustomer: 1 } as never });
  expressApp = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", adminSecret: SECRET });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("porte d'entrée Hono", () => {
  const front = () => createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", secret: SECRET, fallback: (req) => new Response(`express ${req.method} ${new URL(req.url).pathname}`, { status: 299 }) });

  it.each(ROUTES)("%s : même réponse qu'Express", async (path) => {
    ignoreEtag = path.endsWith("/realtime");
    const [e, h] = await Promise.all([viaExpress(path), viaHono(front(), path)]);
    expect(h.status).toBe(e.status);
    expect(pick(h.headers)).toEqual(pick(e.headers));
    expect(stable(h.text)).toBe(stable(e.text));
  });

  it("compare des réponses non vides (zones, offres de l'accueil)", async () => {
    const zones = JSON.parse((await viaHono(front(), "/api/zones")).text);
    expect(zones.map((z: { name: string }) => z.name)).toEqual(expect.arrayContaining(["Agoè", "Bè"]));
    expect(zones.map((z: { name: string }) => z.name)).not.toContain("Fermée");
    const promos = JSON.parse((await viaHono(front(), "/api/promos")).text);
    expect(promos.map((p: { code: string }) => p.code).sort()).toEqual(["AKIF15", "BIENVENUE"]);
  });

  it.each(ROUTES)("%s : même réponse en anglais", async (path) => {
    const headers = { "x-lang": "en" };
    ignoreEtag = path.endsWith("/realtime");
    const [e, h] = await Promise.all([viaExpress(path, { headers }), viaHono(front(), path, { headers })]);
    expect(stable(h.text)).toBe(stable(e.text));
    expect(pick(h.headers)).toEqual(pick(e.headers));
  });

  it("carte d'un restaurant : même réponse pour un client connecté", async () => {
    const headers = { authorization: `Bearer ${customerToken}` };
    const [e, h] = await Promise.all([viaExpress("/api/restaurants/akif", { headers }), viaHono(front(), "/api/restaurants/akif", { headers })]);
    expect(h.status).toBe(200);
    expect(h.text).toBe(e.text);
    // Promo réservée aux comptes : le client connecté y a droit, le visiteur non.
    expect(JSON.parse(h.text).promo.eligible).toBe(true);
    expect(JSON.parse((await viaHono(front(), "/api/restaurants/akif")).text).promo.eligible).toBe(false);
    // Jeton faux : traité comme un visiteur, comme Express.
    const bad = { authorization: "Bearer faux.jeton" };
    expect((await viaHono(front(), "/api/restaurants/akif", { headers: bad })).text).toBe((await viaExpress("/api/restaurants/akif", { headers: bad })).text);
  });

  it.each([
    "/api/orders/ZD-AAAA-BBBB/details",
    "/api/orders/ZD-AAAA-BBBB/receipt",
    "/api/orders/ZD-CCCC-DDDD/details",
    "/api/orders/ZD-CCCC-DDDD/receipt",
  ])("%s : même réponse pour qui a commandé (compte ou clé de reçu)", async (path) => {
    const headers = { authorization: `Bearer ${customerToken}`, "x-receipt-key": receiptKey };
    const [e, h] = await Promise.all([viaExpress(path, { headers }), viaHono(front(), path, { headers })]);
    expect(h.status).toBe(200);
    // photoUrl est un lien signé à la seconde près : même forme, comparée sans lui.
    expect(JSON.parse(h.text.replace(/"photoUrl":"[^"]*"/, '"photoUrl":"x"'))).toEqual(JSON.parse(e.text.replace(/"photoUrl":"[^"]*"/, '"photoUrl":"x"')));
  });

  it("suivi : réponses vraiment remplies et protégées", async () => {
    const track = JSON.parse((await viaHono(front(), "/api/orders/zd-aaaa-bbbb")).text);
    expect(track.driver).toEqual({ firstName: "Kofi", vehicle: "MOTO" });
    expect((await viaHono(front(), "/api/orders/ZD-AAAA-BBBB/details")).status).toBe(403);
    const receipt = JSON.parse((await viaHono(front(), "/api/orders/ZD-AAAA-BBBB/receipt", { headers: { authorization: `Bearer ${customerToken}` } })).text);
    expect(receipt.deliveryCode).toBe("4821");
    const live = JSON.parse((await viaHono(front(), "/api/orders/ZD-AAAA-BBBB/live")).text);
    expect(live.map.to).toEqual({ latitude: 6.131, longitude: 1.24 });
    const rt = await viaHono(front(), "/api/orders/ZD-AAAA-BBBB/realtime");
    expect(rt.headers["cache-control"]).toBe("no-store");
    expect(readLiveTicket(JSON.parse(rt.text).ticket, SECRET)).toEqual(["order:ZD-AAAA-BBBB"]);
  });

  it("suivi : 429 comme Express quand la limite par adresse est atteinte", async () => {
    const full = { limit: async () => ({ success: false }) };
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET, limiters: { lookup: full } });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, limiters: { lookup: full }, fallback: () => new Response(null, { status: 404 }) });
    const e = await request(app).get("/api/orders/ZD-AAAA-BBBB");
    const h = await viaHono(f, "/api/orders/ZD-AAAA-BBBB");
    expect(h.status).toBe(429);
    expect(h.text).toBe(e.text);
    expect(h.headers["retry-after"]).toBe(e.headers["retry-after"]);
    // Les routes hors /api/orders ne sont pas limitées, et une panne du service de limites laisse passer.
    expect((await viaHono(f, "/api/zones")).status).toBe(200);
    const down = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, limiters: { lookup: { limit: async () => Promise.reject(new Error("panne")) } }, fallback: () => new Response(null, { status: 404 }) });
    expect((await viaHono(down, "/api/orders/ZD-AAAA-BBBB")).status).toBe(200);
  });

  it("liste et carte des restaurants : réponses vraiment remplies", async () => {
    const list = JSON.parse((await viaHono(front(), "/api/restaurants?q=chawarma")).text);
    expect(list.map((r: { slug: string }) => r.slug)).toEqual(["akif"]);
    expect(list[0].dishes.map((d: { name: string }) => d.name)).toEqual(["Chawarma poulet"]);
    const page = JSON.parse((await viaHono(front(), "/api/restaurants/akif?surPlace=1")).text);
    expect(page.menuItems.map((m: { name: string }) => m.name)).toContain("Vin rouge");
    expect((await viaHono(front(), "/api/restaurants/akif/delivery-fee")).status).toBe(400);
    expect((await viaHono(front(), "/api/restaurants/inconnu")).status).toBe(404);
  });

  it.each(ROUTES.filter((p) => !/inconnu|INCO|COURT|delivery-fee$|latitude=abc|details|realtime/.test(p)))("%s : 304 avec l'ETag d'Express, comme Express", async (path) => {
    const first = await viaExpress(path);
    const headers = { "if-none-match": first.headers.etag };
    const [e, h] = await Promise.all([viaExpress(path, { headers }), viaHono(front(), path, { headers })]);
    expect(e.status).toBe(304);
    expect(h.status).toBe(304);
    expect(h.text).toBe("");
    // Le client force la relecture : réponse complète.
    const forced = await viaHono(front(), path, { headers: { ...headers, "cache-control": "no-cache" } });
    expect(forced.status).toBe(200);
  });

  it.each(ROUTES)("%s : HEAD sans corps, mêmes en-têtes", async (path) => {
    ignoreEtag = path.endsWith("/realtime");
    const [e, h] = await Promise.all([viaExpress(path, { method: "HEAD" }), viaHono(front(), path, { method: "HEAD" })]);
    expect(h.status).toBe(e.status);
    expect(h.text).toBe("");
    expect(pick(h.headers)).toEqual(pick(e.headers));
  });

  it("passe tout le reste à Express, sans le modifier", async () => {
    const f = front();
    expect((await viaHono(f, "/api/restaurants/akif/menu")).text).toBe("express GET /api/restaurants/akif/menu");
    expect((await viaHono(f, "/api/restaurants/akif", { method: "PATCH" })).text).toBe("express PATCH /api/restaurants/akif");
    expect((await viaHono(f, "/api/zones", { method: "POST" })).text).toBe("express POST /api/zones");
    expect((await viaHono(f, "/api/zones", { method: "OPTIONS" })).text).toBe("express OPTIONS /api/zones");
    expect((await viaHono(f, "/api/promos/check", { method: "POST" })).text).toBe("express POST /api/promos/check");
    expect((await viaHono(f, "/api/zones/locate")).text).toBe("express GET /api/zones/locate");
  });

  it("calcule l'ETag comme Express", () => {
    expect(weakEtag('{"ok":true}')).toBe('W/"b-Ai2R8hgEarLmHKwesT1qcY913ys"');
  });

  it("répond 500 « Erreur interne » et le note au journal si la base échoue", async () => {
    const broken = { zone: { findMany: async () => Promise.reject(new Error("D1 indisponible")) } } as unknown as PrismaClient;
    const errors: { route: string; status: number; message: string }[] = [];
    const { rows, metrics } = recorder();
    const f = createFront(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics, errorLog: { record: (e: never) => errors.push(e) } as never, fallback: () => new Response(null, { status: 404 }) });
    const res = await viaHono(f, "/api/zones");
    expect(res.status).toBe(500);
    expect(JSON.parse(res.text)).toEqual({ error: "Erreur interne" });
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(errors).toEqual([expect.objectContaining({ route: "GET /api/zones", status: 500, message: "Error: D1 indisponible" })]);
    expect(rows.map((r) => r.status)).toContain(500);
  });
});

describe("mesures partagées entre Hono et Express", () => {
  it("compte les routes Hono sous le même nom qu'Express", async () => {
    const e = recorder();
    const h = recorder();
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics: e.metrics });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics: h.metrics, fallback: () => new Response(null, { status: 404 }) });
    for (const path of ROUTES) {
      await request(app).get(path);
      await f.request(`http://api.test${path}`);
    }
    const names = (rows: { route: string }[]) => rows.map((r) => r.route).filter((r) => !r.startsWith(COLD_PREFIX));
    expect(names(h.rows)).toEqual(names(e.rows));
    expect(names(h.rows)).toContain("GET /api/zones");
  });

  it("ne marque qu'une seule première réponse pour tout le Worker", async () => {
    const { rows, metrics } = recorder();
    const firstRequest = firstRequestFlag();
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics, firstRequest });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics, firstRequest, fallback: () => new Response(null, { status: 404 }) });
    await f.request("http://api.test/api/zones");
    await request(app).get("/api/health");
    await f.request("http://api.test/api/promos");
    expect(rows.filter((r) => r.route.startsWith(COLD_PREFIX)).map((r) => r.route)).toEqual([`${COLD_PREFIX}GET /api/zones`]);
  });
});
