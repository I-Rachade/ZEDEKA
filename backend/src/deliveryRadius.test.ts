import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { pickDriver, type Candidate } from "./autoDispatch.js";
import { withinRadius } from "./deliveryRadius.js";

const now = new Date("2026-12-01T09:00:00Z");
const recent = new Date(now.getTime() - 60_000);
// Points de Lomé : à environ 1, 3 et 8 km du livreur (6.1319, 1.2228).
const here = { latitude: 6.1319, longitude: 1.2228 };
const km1 = { latitude: 6.1409, longitude: 1.2228 };
const km3 = { latitude: 6.1589, longitude: 1.2228 };
const km8 = { latitude: 6.2039, longitude: 1.2228 };
const driver = (id: string, radius: number | null, at: { latitude: number; longitude: number } | null = here): Candidate => ({
  id,
  zoneId: null,
  lastLatitude: at?.latitude ?? null,
  lastLongitude: at?.longitude ?? null,
  lastLocationAt: at ? recent : null,
  deliveryRadiusKm: radius,
});

describe("rayon de livraison", () => {
  it("sans rayon : seule la limite générale de 15 km au retrait", () => {
    expect(withinRadius({ deliveryRadiusKm: null }, here, km8, km8)).toBe(true);
    expect(withinRadius({ deliveryRadiusKm: null }, here, { latitude: 6.32, longitude: 1.2228 }, null)).toBe(false);
  });

  it("le retrait et l'adresse de livraison doivent être dans le rayon", () => {
    expect(withinRadius({ deliveryRadiusKm: 5 }, here, km1, km3)).toBe(true);
    expect(withinRadius({ deliveryRadiusKm: 5 }, here, km8, km1)).toBe(false);
    expect(withinRadius({ deliveryRadiusKm: 5 }, here, km1, km8)).toBe(false);
    // Adresse de livraison inconnue : le retrait seul compte.
    expect(withinRadius({ deliveryRadiusKm: 5 }, here, km3, null)).toBe(true);
  });

  it("l'attribution automatique saute le livreur dont le rayon est trop petit", () => {
    const near2km = driver("petit-rayon", 2);
    const far = driver("sans-rayon", null, km1);
    expect(pickDriver([near2km, far], km3, "z1", now, km3)?.id).toBe("sans-rayon");
    expect(pickDriver([near2km], km3, "z1", now, km3)).toBeNull();
    expect(pickDriver([near2km], km1, "z1", now, km1)?.id).toBe("petit-rayon");
  });

  it("sans position récente, un livreur avec rayon n'est pas proposé (rayon invérifiable)", () => {
    expect(pickDriver([driver("aveugle", 5, null)], km1, "z1", now, km1)).toBeNull();
    expect(pickDriver([driver("aveugle", null, null)], km1, "z1", now, km1)?.id).toBe("aveugle");
  });
});

type Row = Record<string, unknown> & { id: string };
const SECRET = "a".repeat(64);

function fakePrisma(drivers: Row[]) {
  const find = (where: Record<string, unknown>) => drivers.find((d) => d.id === where.id) ?? null;
  const update = async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => Object.assign(find(where)!, data);
  return {
    driver: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) => find(where),
      findUniqueOrThrow: async ({ where }: { where: Record<string, unknown> }) => find(where)!,
      update,
    },
  } as unknown as PrismaClient;
}
const base = { status: "APPROVED", active: true, sessionsValidFrom: null, autoOfflineAt: null, deliveryRadiusKm: null };

describe("rayon de livraison : application livreur", () => {
  const drivers: Row[] = [
    { id: "free", employment: "FREELANCE", ...base },
    { id: "staff", employment: "STAFF", ...base },
  ];
  const app = createApp(fakePrisma(drivers), { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: SECRET });
  const as = (id: string) => ({ Authorization: `Bearer ${issueToken(SECRET, Date.now(), "driver", id)}` });

  it("l'indépendant choisit son rayon, ou l'enlève", async () => {
    const res = await request(app).put("/api/livreur/me/radius").set(as("free")).send({ km: 4 }).expect(200);
    expect(res.body.deliveryRadiusKm).toBe(4);
    await request(app).put("/api/livreur/me/radius").set(as("free")).send({ km: null }).expect(200);
    expect(drivers[0].deliveryRadiusKm).toBeNull();
  });

  it("refuse un rayon hors limites", async () => {
    const res = await request(app).put("/api/livreur/me/radius").set(as("free")).send({ km: 40 }).expect(400);
    expect(res.body.error).toMatch(/1 à 15 km/);
    await request(app).put("/api/livreur/me/radius").set(as("free")).send({ km: 0 }).expect(400);
  });

  it("le salarié ne le change pas lui-même : c'est la répartition", async () => {
    const res = await request(app).put("/api/livreur/me/radius").set(as("staff")).send({ km: 3 }).expect(403);
    expect(res.body.error).toMatch(/répartition/);
    expect(drivers[1].deliveryRadiusKm).toBeNull();
  });
});

describe("rayon de livraison : admin", () => {
  const drivers: Row[] = [
    { id: "free", employment: "FREELANCE", ...base },
    { id: "staff", employment: "STAFF", ...base },
  ];
  const app = createApp(fakePrisma(drivers), { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });
  const auth = { Authorization: `Bearer ${issueToken(SECRET, Date.now(), "admin", "admin")}` };

  it("l'équipe règle le rayon d'un salarié", async () => {
    const res = await request(app).patch("/api/admin/drivers/staff").set(auth).send({ deliveryRadiusKm: 6 }).expect(200);
    expect(res.body.deliveryRadiusKm).toBe(6);
  });

  it("mais pas celui d'un indépendant, qui le choisit dans son application", async () => {
    const res = await request(app).patch("/api/admin/drivers/free").set(auth).send({ deliveryRadiusKm: 6 }).expect(403);
    expect(res.body.error).toMatch(/indépendant/);
    expect(drivers[0].deliveryRadiusKm).toBeNull();
  });
});
