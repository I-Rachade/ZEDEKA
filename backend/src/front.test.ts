import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COLD_PREFIX, firstRequestFlag, type Metrics } from "./apiMetrics.js";
import { createApp } from "./app.js";
import { createFront, weakEtag } from "./front.js";
import { realDb } from "./testing/realDb.js";

// Migration d'Express vers Hono (src/front.ts) : chaque route servie par Hono doit répondre comme Express.
// Ce test pose la même requête aux deux et compare statut, en-têtes utiles et corps.

const ORIGIN = "https://zedeka.test";
const ROUTES = ["/api/health", "/api/zones", "/api/policies", "/api/parcel-categories", "/api/promos"];
// En-têtes dont un client dépend (cache, CORS, sécurité, type) ; Date, Connection, etc. varient forcément.
const HEADERS = ["content-type", "content-length", "cache-control", "etag", "vary", "access-control-allow-origin", "x-content-type-options", "x-frame-options", "referrer-policy"];

let prisma: PrismaClient;
let expressApp: ReturnType<typeof createApp>;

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

function pick(headers: Record<string, string>) {
  return Object.fromEntries(HEADERS.filter((h) => headers[h] !== undefined).map((h) => [h, headers[h]]));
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
  const r = await prisma.restaurant.create({ data: { slug: "akif", name: "Akif", phone: "+22890000000", address: "Bè", zoneId: "z-be" } as never });
  await prisma.promo.create({ data: { code: "BIENVENUE", title: "Bienvenue", kind: "PERCENT", value: 10, showOnHome: true, active: true } as never });
  await prisma.promo.create({ data: { code: "AKIF15", title: "Akif", kind: "PERCENT", value: 15, showOnHome: true, active: true, restaurantId: r.id } as never });
  expressApp = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744" });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("porte d'entrée Hono", () => {
  const front = () => createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "22878278744", fallback: (req) => new Response(`express ${req.method} ${new URL(req.url).pathname}`, { status: 299 }) });

  it.each(ROUTES)("%s : même réponse qu'Express", async (path) => {
    const [e, h] = await Promise.all([viaExpress(path), viaHono(front(), path)]);
    expect(h.status).toBe(e.status);
    expect(pick(h.headers)).toEqual(pick(e.headers));
    expect(h.text).toBe(e.text);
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
    const [e, h] = await Promise.all([viaExpress(path, { headers }), viaHono(front(), path, { headers })]);
    expect(h.text).toBe(e.text);
    expect(pick(h.headers)).toEqual(pick(e.headers));
  });

  it.each(ROUTES)("%s : 304 avec l'ETag d'Express, comme Express", async (path) => {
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
    const [e, h] = await Promise.all([viaExpress(path, { method: "HEAD" }), viaHono(front(), path, { method: "HEAD" })]);
    expect(h.status).toBe(e.status);
    expect(h.text).toBe("");
    expect(pick(h.headers)).toEqual(pick(e.headers));
  });

  it("passe tout le reste à Express, sans le modifier", async () => {
    const f = front();
    expect((await viaHono(f, "/api/restaurants")).text).toBe("express GET /api/restaurants");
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
    const f = createFront(broken, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", metrics, errorLog: { record: (e: never) => errors.push(e) } as never, fallback: () => new Response(null, { status: 404 }) });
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
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", metrics: e.metrics });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", metrics: h.metrics, fallback: () => new Response(null, { status: 404 }) });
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
    const app = createApp(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", metrics, firstRequest });
    const f = createFront(prisma, { frontendOrigin: ORIGIN, zedekaWhatsapp: "", metrics, firstRequest, fallback: () => new Response(null, { status: 404 }) });
    await f.request("http://api.test/api/zones");
    await request(app).get("/api/health");
    await f.request("http://api.test/api/promos");
    expect(rows.filter((r) => r.route.startsWith(COLD_PREFIX)).map((r) => r.route)).toEqual([`${COLD_PREFIX}GET /api/zones`]);
  });
});
