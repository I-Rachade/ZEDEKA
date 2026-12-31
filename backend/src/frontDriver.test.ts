import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Metrics } from "./apiMetrics.js";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { createFront } from "./front.js";
import { realDb } from "./testing/realDb.js";

// Migration vers Hono, groupe 6 : lectures de l'appli livreur (src/front.ts, driverAccountReads).
// Même requête posée à Express et à Hono sur la même base : même statut, mêmes en-têtes utiles, même corps.

const ORIGIN = "https://zedeka.test";
const SECRET = "secret-de-test-assez-long-pour-les-jetons";
const HEADERS = ["content-type", "content-length", "cache-control", "vary", "access-control-allow-origin", "x-content-type-options", "x-frame-options", "referrer-policy"];
const PATHS = ["/api/livreur/me", "/api/livreur/interests", "/api/livreur/current", "/api/livreur/today", "/api/livreur/cash", "/api/livreur/earnings", "/api/livreur/history"];

let prisma: PrismaClient;
let expressApp: ReturnType<typeof createApp>;
let front: ReturnType<typeof createFront>;
const tokens: Record<string, string> = {};

// Heure du serveur (/current) : seule valeur qui change d'une réponse à l'autre ; l'ETag en dépend aussi.
const stable = (text: string) => text.replace(/"serverTime":"[^"]*"/, '"serverTime":"…"');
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
const pick = (h: Record<string, string>, text: string) => {
  const out = Object.fromEntries(HEADERS.filter((k) => h[k] !== undefined).map((k) => [k, h[k]]));
  // ETag comparé seulement quand le corps ne contient pas l'heure du serveur.
  if (!text.includes('"serverTime"')) out.etag = h.etag;
  return out;
};
async function same(path: string, headers: Record<string, string> = {}, method = "GET") {
  const e = await viaExpress(path, headers, method);
  const h = await viaHono(path, headers, method);
  expect({ status: h.status, headers: pick(h.headers, h.text), text: stable(h.text) }).toEqual({ status: e.status, headers: pick(e.headers, e.text), text: stable(e.text) });
  return h;
}
const auth = (who: string) => ({ authorization: `Bearer ${tokens[who]}` });

beforeAll(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z-be", name: "Bè", latitude: 6.13, longitude: 1.24, deliveryFee: 700 } });
  const r = await prisma.restaurant.create({ data: { slug: "akif", name: "Akif", phone: "+22890000000", address: "Bè", zoneId: "z-be" } as never });
  await prisma.driver.createMany({
    data: [
      { id: "d-sal", name: "Kofi", phone: "+22890000001", employment: "STAFF", monthlySalary: 60000, zoneId: "z-be", lastLatitude: 6.13, lastLongitude: 1.24 },
      { id: "d-ind", name: "Yawo", phone: "+22890000002", employment: "FREELANCE" },
      { id: "d-attente", name: "Komi", phone: "+22890000003", status: "PENDING" },
      { id: "d-coupe", name: "Edem", phone: "+22890000004", active: false },
      { id: "d-revoque", name: "Sena", phone: "+22890000005", sessionsValidFrom: new Date(Date.now() + 60_000) },
    ] as never,
  });
  const base = { restaurantId: r.id, zoneId: "z-be", customerName: "Ama", customerPhone: "+22890111111", address: "Bè, derrière la pharmacie", latitude: 6.131, longitude: 1.24, paymentMethod: "CASH", subtotal: 2500, deliveryFee: 700, total: 3200 };
  const now = Date.now();
  // Course en cours acceptée, course proposée, course livrée aujourd'hui en espèces (à remettre), course annulée.
  const accepted = await prisma.order.create({ data: { ...base, code: "ZD-AAAA-AAAA", driverId: "d-sal", status: "PICKED_UP", deliveryCode: "4821" } as never });
  await prisma.driverAssignment.create({ data: { orderId: accepted.id, driverId: "d-sal", status: "ACCEPTED", respondedAt: new Date(now - 60_000) } });
  const offered = await prisma.order.create({ data: { ...base, code: "ZD-BBBB-BBBB", status: "READY" } as never });
  await prisma.driverAssignment.create({ data: { orderId: offered.id, driverId: "d-sal", status: "SENT" } });
  await prisma.order.create({ data: { ...base, code: "ZD-CCCC-CCCC", driverId: "d-sal", status: "DELIVERED", deliveredAt: new Date(now - 30 * 60_000), driverEarning: 500, driverRating: 5 } as never });
  await prisma.order.create({ data: { ...base, code: "ZD-DDDD-DDDD", driverId: "d-sal", status: "CANCELLED", cancelledAt: new Date(now - 90 * 60_000) } as never });
  await prisma.toolInterest.create({ data: { partnerType: "DRIVER", partnerId: "d-sal", partnerName: "Kofi", tool: "WALLET" } });
  for (const id of ["sal", "ind", "attente", "coupe", "revoque"]) tokens[id] = issueToken(SECRET, now, "driver", `d-${id}`, 3_600_000);
  tokens.client = issueToken(SECRET, now, "customer", "c1", 3_600_000);
  expressApp = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", adminSecret: SECRET });
  front = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", secret: SECRET, fallback: () => new Response("express", { status: 299 }) });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("espace livreur servi par Hono", () => {
  it.each(PATHS)("%s : même réponse qu'Express (salarié et indépendant)", async (path) => {
    await same(path, auth("sal"));
    await same(path, auth("ind"));
  });

  it("réponses vraiment remplies", async () => {
    const current = JSON.parse((await same("/api/livreur/current", auth("sal"))).text);
    expect(current.active.map((o: { code: string }) => o.code)).toEqual(["ZD-AAAA-AAAA"]);
    expect(current.offers).toHaveLength(1);
    const today = JSON.parse((await same("/api/livreur/today", auth("sal"))).text);
    expect(today).toMatchObject({ count: 1, earnings: 500, cash: 3200, rating: 5 });
    expect(JSON.parse((await same("/api/livreur/cash", auth("sal"))).text).total).toBe(3200);
    expect(JSON.parse((await same("/api/livreur/history", auth("sal"))).text)).toHaveLength(2);
    expect(JSON.parse((await same("/api/livreur/me", auth("sal"))).text)).toMatchObject({ name: "Kofi", employment: "STAFF", delivered: 1 });
    expect(JSON.parse((await same("/api/livreur/interests", auth("sal"))).text).tools).toContain("WALLET");
  });

  it("note le signe de vie comme Express", async () => {
    await prisma.driver.update({ where: { id: "d-ind" }, data: { lastSeenAt: null } });
    await viaHono("/api/livreur/me", auth("ind"));
    expect((await prisma.driver.findUniqueOrThrow({ where: { id: "d-ind" } })).lastSeenAt).toBeInstanceOf(Date);
  });

  it.each(["", "Bearer abc", "client", "attente", "coupe", "revoque"])("connexion refusée (%s) : même 401 qu'Express", async (who) => {
    const headers = who === "" ? {} : who.startsWith("Bearer") ? { authorization: who } : auth(who);
    for (const path of ["/api/livreur/me", "/api/livreur/current"]) expect((await same(path, headers)).status).toBe(401);
  });

  it("304 avec l'ETag d'Express, HEAD, anglais", async () => {
    const first = await viaExpress("/api/livreur/history", auth("sal"));
    expect((await same("/api/livreur/history", { ...auth("sal"), "if-none-match": first.headers.etag })).status).toBe(304);
    await same("/api/livreur/me", auth("sal"), "HEAD");
    await same("/api/livreur/today", { ...auth("sal"), "x-lang": "en" });
    await same("/api/livreur/me", { "x-lang": "en" });
  });

  it("le reste de l'espace livreur passe à Express", async () => {
    for (const [method, path] of [["PATCH", "/api/livreur/online"], ["GET", "/api/livreur/wallet"], ["GET", "/api/livreur/bonus"], ["GET", "/api/livreur/orders/x"], ["GET", "/api/livreur/me/"], ["POST", "/api/livreur/pin/login"]]) {
      expect((await viaHono(path, auth("sal"), method)).text).toBe("express");
    }
  });

  it("compte les réponses sous le même nom qu'Express, 401 compris", async () => {
    const rows: string[] = [];
    const metrics = { record: (route: string) => rows.push(route), flush: async () => {}, heartbeat: async () => {}, pending: () => [] } as unknown as Metrics;
    const expressRows: string[] = [];
    const expressMetrics = { ...metrics, record: (route: string) => expressRows.push(route) } as unknown as Metrics;
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET, metrics: expressMetrics, firstRequest: () => false });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, metrics, firstRequest: () => false, fallback: () => new Response(null) });
    for (const [path, headers] of [["/api/livreur/current", auth("sal")], ["/api/livreur/current", {}], ["/api/livreur/today", auth("coupe")]] as const) {
      await request(app).get(path).set(headers);
      await f.request(`http://api.test${path}`, { headers });
    }
    expect(rows).toEqual(expressRows);
    expect(rows).toContain("GET /api/livreur/current (sans route)");
  });

  it("base en panne : 500 « Erreur interne » comme Express", async () => {
    const broken = new Proxy(prisma, { get: (t, k) => (k === "driver" ? { findUnique: async () => Promise.reject(new Error("D1 indisponible")) } : Reflect.get(t, k)) }) as PrismaClient;
    const app = createApp(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", adminSecret: SECRET });
    const f = createFront(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", secret: SECRET, fallback: () => new Response(null) });
    const e = await request(app).get("/api/livreur/today").set(auth("sal"));
    const h = await viaHono("/api/livreur/today", auth("sal"), "GET", f);
    expect(h.status).toBe(500);
    expect(h.text).toBe(e.text);
  });
});
