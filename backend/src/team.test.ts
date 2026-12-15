import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { DIRECTOR_MERCHANT_FIELDS, DIRECTOR_RESTAURANT_MONEY_FIELDS, dispatcherMay, lockedFieldsChanged, staffMay } from "./team.js";
import { issueToken } from "./auth.js";

describe("droits du dispatcheur", () => {
  it("ouvre les commandes, la répartition et les livreurs, pas les finances ni les réglages", () => {
    expect(dispatcherMay("GET", "/dispatch")).toBe(true);
    expect(dispatcherMay("POST", "/dispatch/issues/abc/resolve")).toBe(true);
    expect(dispatcherMay("PATCH", "/orders/abc")).toBe(true);
    expect(dispatcherMay("GET", "/drivers")).toBe(true);
    expect(dispatcherMay("PATCH", "/drivers/abc")).toBe(true);
    expect(dispatcherMay("POST", "/drivers")).toBe(false);
    expect(dispatcherMay("GET", "/restaurants/abc")).toBe(true);
    expect(dispatcherMay("PATCH", "/restaurants/abc")).toBe(false);
    expect(dispatcherMay("GET", "/finance/cash")).toBe(false);
    expect(dispatcherMay("GET", "/report")).toBe(false);
    expect(dispatcherMay("GET", "/settings")).toBe(false);
    expect(dispatcherMay("GET", "/team")).toBe(false);
    expect(dispatcherMay("GET", "/vendor-applications")).toBe(false);
  });
});

describe("droits de la managerin", () => {
  it("ajoute les demandes aux écrans du dispatcheur, sans finances, réglages, candidatures ni équipe", () => {
    expect(staffMay("MANAGER", "GET", "/requests")).toBe(true);
    expect(staffMay("MANAGER", "POST", "/requests/abc/notes")).toBe(true);
    expect(staffMay("MANAGER", "PATCH", "/orders/abc")).toBe(true);
    expect(staffMay("MANAGER", "PUT", "/dispatch/auto")).toBe(true);
    expect(staffMay("MANAGER", "GET", "/restaurants/abc")).toBe(true);
    expect(staffMay("MANAGER", "PATCH", "/restaurants/abc")).toBe(false);
    expect(staffMay("MANAGER", "GET", "/vendor-applications")).toBe(false);
    expect(staffMay("MANAGER", "GET", "/finance/cash")).toBe(false);
    expect(staffMay("MANAGER", "GET", "/settings")).toBe(false);
    expect(staffMay("MANAGER", "GET", "/team")).toBe(false);
    expect(staffMay("DISPATCHER", "GET", "/requests")).toBe(false);
    expect(staffMay("DIRECTOR", "GET", "/requests")).toBe(true);
  });
});

describe("droits de l'administrateur adjoint", () => {
  it("voit tout et gère le travail courant, sans toucher à l'équipe, aux réglages, aux zones, aux tarifs ni aux finances", () => {
    for (const path of ["/team", "/settings", "/zones", "/parcel-categories", "/finance/cash", "/finance/settlements", "/report", "/vendor-applications", "/requests"]) {
      expect(staffMay("DEPUTY", "GET", path)).toBe(true);
    }
    expect(staffMay("DEPUTY", "POST", "/restaurants")).toBe(true);
    expect(staffMay("DEPUTY", "PATCH", "/restaurants/abc")).toBe(true);
    expect(staffMay("DEPUTY", "PUT", "/restaurants/abc/access")).toBe(true);
    expect(staffMay("DEPUTY", "POST", "/restaurants/abc/items")).toBe(true);
    expect(staffMay("DEPUTY", "POST", "/drivers")).toBe(true);
    expect(staffMay("DEPUTY", "PATCH", "/orders/abc")).toBe(true);
    expect(staffMay("DEPUTY", "PUT", "/dispatch/auto")).toBe(true);
    expect(staffMay("DEPUTY", "POST", "/requests")).toBe(true);
    expect(staffMay("DEPUTY", "POST", "/vendor-applications/abc/approve")).toBe(true);
    expect(staffMay("DEPUTY", "POST", "/team")).toBe(false);
    expect(staffMay("DEPUTY", "PATCH", "/team/abc")).toBe(false);
    expect(staffMay("DEPUTY", "PATCH", "/settings")).toBe(false);
    expect(staffMay("DEPUTY", "POST", "/zones")).toBe(false);
    expect(staffMay("DEPUTY", "PATCH", "/zones/abc")).toBe(false);
    expect(staffMay("DEPUTY", "PATCH", "/parcel-categories/abc")).toBe(false);
    expect(staffMay("DEPUTY", "POST", "/finance/cash")).toBe(false);
    expect(staffMay("DEPUTY", "PATCH", "/finance/settlements/abc")).toBe(false);
  });

  it("l'argent des livreurs, des clients et des entreprises reste au directeur (audit du 15 décembre 2026)", () => {
    for (const [m, p] of [
      ["POST", "/plus/c1/payments"],
      ["POST", "/plus/c1/stop"],
      ["POST", "/sponsors/r1"],
      ["POST", "/challenges"],
      ["POST", "/challenges/ch1/rewards"],
      ["DELETE", "/challenges/ch1"],
      ["POST", "/leases"],
      ["PATCH", "/leases/l1"],
      ["POST", "/leases/l1/payments"],
      ["POST", "/lease-payments/p1/review"],
      ["POST", "/rider-finance/requests/r1/status"],
      ["PUT", "/drivers/d1/fee"],
      ["POST", "/drivers/d1/subscriptions"],
      ["POST", "/companies/c1/invoices/2026-12/paid"],
    ]) {
      expect(staffMay("DEPUTY", m, p), `${m} ${p}`).toBe(false);
      expect(staffMay("DIRECTOR", m, p)).toBe(true);
    }
    // En lecture, et le travail courant sur les livreurs et les entreprises, l'adjoint garde la main.
    expect(staffMay("DEPUTY", "GET", "/leases")).toBe(true);
    expect(staffMay("DEPUTY", "GET", "/drivers/d1/fee")).toBe(true);
    expect(staffMay("DEPUTY", "PATCH", "/drivers/d1")).toBe(true);
    expect(staffMay("DEPUTY", "PATCH", "/companies/c1")).toBe(true);
    expect(staffMay("DEPUTY", "POST", "/companies/c1/members")).toBe(true);
    // Le comptable garde les paiements du leasing à confirmer.
    expect(staffMay("ACCOUNTANT", "POST", "/lease-payments/p1/review")).toBe(true);
  });

  it("champs d'argent d'un restaurant ou d'un marchand : seuls ceux qui changent comptent", () => {
    const current = { payoutPhone: "+22890000000", commissionRate: 10, subscriptionFee: 15000, plan: "ESSENTIEL" };
    expect(lockedFieldsChanged({ name: "Chez Ama", payoutPhone: "+22890000000", commissionRate: 10 }, current, DIRECTOR_RESTAURANT_MONEY_FIELDS)).toEqual([]);
    expect(lockedFieldsChanged({ commissionRate: 15 }, current, DIRECTOR_RESTAURANT_MONEY_FIELDS)).toEqual(["commissionRate"]);
    expect(lockedFieldsChanged({ plan: "PREMIUM" }, current, DIRECTOR_RESTAURANT_MONEY_FIELDS)).toEqual(["plan"]);
    expect(lockedFieldsChanged({ liveMonthlyFee: 5000 }, { liveMonthlyFee: null }, DIRECTOR_MERCHANT_FIELDS)).toEqual(["liveMonthlyFee"]);
    expect(lockedFieldsChanged({ active: false }, { liveMonthlyFee: null }, DIRECTOR_MERCHANT_FIELDS)).toEqual([]);
  });

  it("seuls le directeur et l'adjoint déposent la photo et les pièces d'un livreur", () => {
    expect(staffMay("DIRECTOR", "PUT", "/drivers/d1/documents/id_card")).toBe(true);
    expect(staffMay("DEPUTY", "PUT", "/drivers/d1/documents/selfie")).toBe(true);
    expect(staffMay("MANAGER", "PUT", "/drivers/d1/documents/selfie")).toBe(false);
    expect(staffMay("DISPATCHER", "PUT", "/drivers/d1/documents/selfie")).toBe(false);
  });
});

describe("comptes de l'équipe", () => {
  const STRONG = { adminPassword: "un-mot-de-passe-solide", adminSecret: "a".repeat(64) };
  const members = [
    { id: "m1", name: "Koffi", email: "koffi@zedeka.tg", passwordHash: bcrypt.hashSync("dispatch-2026", 4), role: "DISPATCHER", active: true },
    { id: "m2", name: "Ama", email: "ama@zedeka.tg", passwordHash: bcrypt.hashSync("ancien-compte", 4), role: "DISPATCHER", active: false },
    { id: "m3", name: "Esi", email: "esi@zedeka.tg", passwordHash: bcrypt.hashSync("adjointe-2026", 4), role: "DEPUTY", active: true },
  ];
  const prisma = {
    teamMember: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) => members.find((m) => m.id === where.id || m.email === where.email) ?? null,
      update: async () => ({}),
    },
  } as unknown as PrismaClient;
  const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", ...STRONG });

  it("connecte un membre avec son adresse et limite le dispatcheur à ses écrans", async () => {
    await request(app).post("/api/admin/login").send({ email: "koffi@zedeka.tg", password: "faux" }).expect(401);
    const res = await request(app).post("/api/admin/login").send({ email: " Koffi@Zedeka.tg ", password: "dispatch-2026" }).expect(200);
    expect(res.body.role).toBe("DISPATCHER");
    const auth = { authorization: `Bearer ${res.body.token}` };
    const me = await request(app).get("/api/admin/me").set(auth).expect(200);
    expect(me.body).toEqual({ id: "m1", name: "Koffi", role: "DISPATCHER" });
    await request(app).get("/api/admin/settings").set(auth).expect(403);
    await request(app).get("/api/admin/team").set(auth).expect(403);
  });

  it("refuse un compte désactivé, même avec un jeton encore valide", async () => {
    await request(app).post("/api/admin/login").send({ email: "ama@zedeka.tg", password: "ancien-compte" }).expect(401);
    const ok = await request(app).post("/api/admin/login").send({ email: "koffi@zedeka.tg", password: "dispatch-2026" }).expect(200);
    members[0].active = false;
    await request(app).get("/api/admin/me").set({ authorization: `Bearer ${ok.body.token}` }).expect(401);
    members[0].active = true;
  });

  it("empêche le dispatcheur de changer le nom ou le numéro d'un livreur", async () => {
    const res = await request(app).post("/api/admin/login").send({ email: "koffi@zedeka.tg", password: "dispatch-2026" }).expect(200);
    const auth = { authorization: `Bearer ${res.body.token}` };
    const denied = await request(app).patch("/api/admin/drivers/d1").set(auth).send({ phone: "+228 90 00 00 00" }).expect(403);
    expect(denied.body.error).toMatch(/directeur/);
    await request(app).patch("/api/admin/drivers/d1").set(auth).send({ name: "Autre nom" }).expect(403);
  });

  it("empêche le dispatcheur de changer les frais de livraison d'une commande", async () => {
    const res = await request(app).post("/api/admin/login").send({ email: "koffi@zedeka.tg", password: "dispatch-2026" }).expect(200);
    const auth = { authorization: `Bearer ${res.body.token}` };
    const withOrder = createApp({ ...prisma, order: { findUnique: async () => ({ id: "o1", status: "PENDING", zoneId: "z1", locationRequest: null }) } } as unknown as PrismaClient, { frontendOrigin: "", zedekaWhatsapp: "", ...STRONG });
    const denied = await request(withOrder).patch("/api/admin/orders/o1").set(auth).send({ deliveryFee: 0 }).expect(403);
    expect(denied.body.error).toMatch(/directeur/);
    await request(withOrder).patch("/api/admin/orders/o1").set(auth).send({ extraFee: 0 }).expect(403);
  });

  it("empêche le dispatcheur d'accorder une remise ou de cocher « payé »", async () => {
    const res = await request(app).post("/api/admin/login").send({ email: "koffi@zedeka.tg", password: "dispatch-2026" }).expect(200);
    const auth = { authorization: `Bearer ${res.body.token}` };
    const withOrder = createApp({ ...prisma, order: { findUnique: async () => ({ id: "o1", status: "PENDING", zoneId: "z1", locationRequest: null }) } } as unknown as PrismaClient, { frontendOrigin: "", zedekaWhatsapp: "", ...STRONG });
    const denied = await request(withOrder).patch("/api/admin/orders/o1").set(auth).send({ discount: 500 }).expect(403);
    expect(denied.body.error).toMatch(/managerin/);
    await request(withOrder).patch("/api/admin/orders/o1").set(auth).send({ paymentStatus: "PAID" }).expect(403);
  });

  it("administrateur adjoint : ni comptes, ni réglages, ni salaire", async () => {
    const res = await request(app).post("/api/admin/login").send({ email: "esi@zedeka.tg", password: "adjointe-2026" }).expect(200);
    expect(res.body.role).toBe("DEPUTY");
    const auth = { authorization: `Bearer ${res.body.token}` };
    await request(app).post("/api/admin/team").set(auth).send({ name: "Nouveau", email: "n@zedeka.tg", password: "x".repeat(12), role: "DIRECTOR" }).expect(403);
    await request(app).patch("/api/admin/team/m1").set(auth).send({ role: "DIRECTOR" }).expect(403);
    await request(app).patch("/api/admin/settings").set(auth).send({}).expect(403);
    await request(app).patch("/api/admin/zones/z1").set(auth).send({}).expect(403);
    const salary = await request(app).patch("/api/admin/drivers/d1").set(auth).send({ monthlySalary: 90000 }).expect(403);
    expect(salary.body.error).toMatch(/salaire/);
  });

  it("refuse tout jeton admin quand la clé des jetons est trop courte", async () => {
    const weak = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: STRONG.adminPassword, adminSecret: "courte" });
    const forged = issueToken("courte");
    await request(weak).get("/api/admin/me").set({ authorization: `Bearer ${forged}` }).expect(401);
  });

  it("garde le mot de passe du directeur", async () => {
    const res = await request(app).post("/api/admin/login").send({ password: STRONG.adminPassword }).expect(200);
    const me = await request(app).get("/api/admin/me").set({ authorization: `Bearer ${res.body.token}` }).expect(200);
    expect(me.body.role).toBe("DIRECTOR");
  });
});
