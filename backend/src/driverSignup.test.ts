import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { acceptedVehicles, DEFAULT_SIGNUP_RULES, parseSignupRules } from "./driverSignup.js";

type Row = Record<string, unknown> & { id: string };

// Base en mémoire : livreurs, codes, réglages et alertes de l'équipe.
function fakePrisma(rules: string | null = null) {
  const drivers: Row[] = [];
  const codes: Row[] = [];
  let n = 0;
  const match = (row: Row, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => row[k] === v);
  const apply = (row: Row, data: Record<string, unknown>) => Object.assign(row, data);
  const settings = { id: 1, driverSignupRules: rules };
  const prisma = {
    settings: { findFirst: async () => settings, upsert: async () => settings },
    driver: {
      findMany: async ({ where }: { where: { phone: { endsWith: string } } }) => drivers.filter((d) => String(d.phone).endsWith(where.phone.endsWith)),
      findUnique: async ({ where }: { where: Record<string, unknown> }) => drivers.find((d) => match(d, where)) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `d${++n}`, active: true, status: "APPROVED", pinHash: null, pinAttempts: 0, pinFailTotal: 0, pinLockedUntil: null, pinResetUntil: null, createdAt: new Date(), ...data };
        drivers.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => apply(drivers.find((d) => match(d, where))!, data),
    },
    otpCode: {
      findMany: async ({ where }: { where: { phone: string } }) => codes.filter((c) => c.phone === where.phone),
      create: async ({ data }: { data: Record<string, unknown> }) => codes.push({ id: `o${++n}`, attempts: 0, consumedAt: null, createdAt: new Date(), ...data }),
      findFirst: async ({ where }: { where: { phone: string } }) => [...codes].reverse().find((c) => c.phone === where.phone && !c.consumedAt) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => apply(codes.find((c) => c.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: { phone: string }; data: Record<string, unknown> }) => {
        codes.filter((c) => c.phone === where.phone && !c.consumedAt).forEach((c) => apply(c, data));
      },
    },
    staffNotification: { create: async () => ({}), createMany: async () => ({ count: 0 }), findFirst: async () => null, upsert: async () => ({}) },
    staffNotificationSetting: { findMany: async () => [] },
    adminUser: { findMany: async () => [] },
    pushSubscription: { findMany: async () => [] },
  };
  return { prisma: prisma as unknown as PrismaClient, drivers };
}

const appFor = (prisma: PrismaClient) => createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: "a".repeat(64), otpDevCodes: true });

async function signup(app: ReturnType<typeof appFor>, body: Record<string, unknown>) {
  const sent = await request(app).post("/api/livreur/signup/otp").send({ phone: "90123456" }).expect(200);
  return request(app)
    .post("/api/livreur/signup")
    .send({ phone: "90123456", code: sent.body.devCode, name: "Kossi Agbeko", pin: "2580", acceptTerms: true, ...body });
}

describe("règles d'inscription des livreurs", () => {
  it("valeur absente ou abîmée : règles par défaut (moto, vélo, voiture ; permis pour la voiture)", () => {
    expect(parseSignupRules(null)).toEqual(DEFAULT_SIGNUP_RULES);
    expect(parseSignupRules("{pas du json")).toEqual(DEFAULT_SIGNUP_RULES);
    expect(DEFAULT_SIGNUP_RULES.VOITURE.documents).toContain("Permis de conduire");
  });

  it("ne propose que les engins acceptés", () => {
    const rules = { ...DEFAULT_SIGNUP_RULES, VELO: { accepted: false, documents: [] } };
    expect(acceptedVehicles(rules).map((v) => v.vehicle)).toEqual(["MOTO", "VOITURE"]);
  });

  it("refuse des règles sans aucun engin accepté", () => {
    const none = JSON.stringify({ MOTO: { accepted: false, documents: [] }, VELO: { accepted: false, documents: [] }, VOITURE: { accepted: false, documents: [] } });
    expect(parseSignupRules(none)).toEqual(DEFAULT_SIGNUP_RULES);
  });
});

describe("inscription d'un livreur indépendant", () => {
  it("crée une candidature livraison, pas un dossier Zed, et rappelle les pièces de l'engin", async () => {
    const { prisma, drivers } = fakePrisma();
    const app = appFor(prisma);
    const res = await signup(app, { vehicle: "VOITURE", plate: "tg 1234 ab" });
    expect(res.status).toBe(201);
    expect(res.body.application).toMatchObject({ name: "Kossi Agbeko", status: "PENDING", documents: ["Pièce d'identité", "Permis de conduire"] });
    expect(drivers[0]).toMatchObject({ vehicle: "VOITURE", plate: "TG 1234 AB", status: "PENDING", active: false, deliveries: true, employment: "FREELANCE" });
    expect(drivers[0].zedStatus).toBeUndefined();
    // Connexion avant validation : la candidature et les pièces, sans ouvrir l'appli.
    const login = await request(app).post("/api/livreur/pin/login").send({ phone: "90123456", pin: "2580" }).expect(200);
    expect(login.body.token).toBeUndefined();
    expect(login.body.application).toMatchObject({ status: "PENDING", documents: ["Pièce d'identité", "Permis de conduire"] });
    expect(login.body.application.zed).toBeUndefined();
  });

  it("vélo sans plaque ; moto sans plaque refusée", async () => {
    const velo = fakePrisma();
    expect((await signup(appFor(velo.prisma), { vehicle: "VELO" })).status).toBe(201);
    expect(velo.drivers[0].plate).toBeNull();
    const moto = fakePrisma();
    const res = await signup(appFor(moto.prisma), { vehicle: "MOTO" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/plaque/);
  });

  it("engin non accepté dans les réglages : refusé", async () => {
    const rules = JSON.stringify({ ...DEFAULT_SIGNUP_RULES, VOITURE: { accepted: false, documents: [] } });
    const { prisma, drivers } = fakePrisma(rules);
    const app = appFor(prisma);
    const offered = await request(app).get("/api/livreur/signup/rules").expect(200);
    expect(offered.body.vehicles.map((v: { vehicle: string }) => v.vehicle)).toEqual(["MOTO", "VELO"]);
    const res = await signup(app, { vehicle: "VOITURE", plate: "TG 1234 AB" });
    expect(res.status).toBe(400);
    expect(drivers).toHaveLength(0);
  });

  it("numéro déjà inscrit : invité à se connecter", async () => {
    const { prisma, drivers } = fakePrisma();
    drivers.push({ id: "d0", name: "Afi", phone: "+22890123456" });
    const res = await request(appFor(prisma)).post("/api/livreur/signup/otp").send({ phone: "90123456" }).expect(409);
    expect(res.body.login).toBe(true);
  });
});
