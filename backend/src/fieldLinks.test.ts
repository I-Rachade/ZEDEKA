import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { accountTypeFor, domainOf, isFieldToken, newFieldToken, statusForInterest, storeCategoryOf } from "./fieldLinks.js";
import { checkPin } from "./pin.js";
import { fieldLinkRouter } from "./routes/fieldLinks.js";

const TOKEN = "abcdefghijklmnopqrstuvwx";

function fake(opts: { ended?: boolean; customers?: { id: string; phone: string }[]; restaurants?: { phone: string }[] } = {}) {
  const leads: Record<string, unknown>[] = [];
  const customers = [...(opts.customers ?? [])] as Record<string, unknown>[];
  const merchants: Record<string, unknown>[] = [];
  const restaurants = [...(opts.restaurants ?? [])].map((r, i) => ({ id: `r${i}`, slug: `x${i}`, deletedAt: null, ...r })) as Record<string, unknown>[];
  const link = { id: "fl1", token: TOKEN, name: "Romeo", endedAt: opts.ended ? new Date() : null };
  const pick = (row: Record<string, unknown>) => row;
  const prisma = {
    fieldLink: { findUnique: async ({ where }: { where: { token: string } }) => (where.token === TOKEN ? link : null) },
    salesLead: {
      findMany: async () => leads,
      findFirst: async ({ where }: { where: { id: string; fieldLinkId: string } }) => leads.find((l) => l.id === where.id && l.fieldLinkId === where.fieldLinkId) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `l${leads.length + 1}`, accountCreatedAt: null, createdAt: new Date(), ...data };
        leads.push(row);
        return pick(row);
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = leads.find((l) => l.id === where.id)!;
        Object.assign(row, data);
        return pick(row);
      },
    },
    restaurant: {
      findMany: async () => restaurants,
      findUnique: async ({ where }: { where: { slug: string } }) => restaurants.find((r) => r.slug === where.slug) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `r${restaurants.length + 1}`, ...data };
        restaurants.push(row);
        return row;
      },
    },
    customer: {
      findUnique: async ({ where }: { where: { phone: string } }) => customers.find((c) => c.phone === where.phone) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `c${customers.length + 1}`, ...data };
        customers.push(row);
        return row;
      },
      delete: async () => ({}),
    },
    merchant: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `m${merchants.length + 1}`, ...data };
        merchants.push(row);
        return row;
      },
    },
    settings: { findFirst: async () => ({ id: 1, vendorSubscriptionFee: 15000, proSubscriptionFee: 30000 }), upsert: async () => ({ id: 1, vendorSubscriptionFee: 15000, proSubscriptionFee: 30000 }) },
  } as unknown as PrismaClient;
  const app = express();
  app.use(express.json());
  app.use("/api", fieldLinkRouter(prisma));
  return { app, leads, customers, merchants, restaurants };
}

const visit = {
  name: "Chez Ama",
  contact: "Ama Koffi",
  phone: "90 11 22 33",
  category: "maquis",
  area: "Bè",
  landmark: "face à la pharmacie",
  latitude: 6.13,
  longitude: 1.22,
  locationAccuracy: 12.4,
  openingHours: [{ day: 1, open: "08:00", close: "22:00" }],
  interest: "YES",
};

describe("prospection sur le terrain", () => {
  it("domaines, type de compte, jeton", () => {
    expect(domainOf("maquis")?.kind).toBe("RESTAURANT");
    expect(domainOf("pharmacie")?.kind).toBe("SHOP");
    expect(accountTypeFor("RESTAURANT")).toBe("RESTAURANT");
    expect(accountTypeFor("ONLINE_SELLER")).toBe("MERCHANT");
    expect(accountTypeFor("COMPANY")).toBeNull();
    expect(storeCategoryOf("mode")).toBe("mode");
    expect(storeCategoryOf("maquis")).toBeNull();
    expect(statusForInterest("NO")).toBe("LOST");
    expect(statusForInterest("LATER")).toBe("VISITED");
    expect(isFieldToken(newFieldToken())).toBe(true);
  });

  it("lien inconnu ou terminé : refusé", async () => {
    expect((await request(fake().app).get("/api/terrain/zzzzzzzzzzzzzzzzzzzzzzzz")).status).toBe(404);
    const res = await request(fake({ ended: true }).app).get(`/api/terrain/${TOKEN}`);
    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/terminé/);
  });

  it("fiche : numéro normalisé, type déduit du domaine, prospecteur noté comme commercial", async () => {
    const { app, leads } = fake();
    const res = await request(app).post(`/api/terrain/${TOKEN}/leads`).send(visit);
    expect(res.status).toBe(201);
    expect(res.body.account).toBe("RESTAURANT");
    expect(leads[0]).toMatchObject({ phone: "+22890112233", kind: "RESTAURANT", status: "VISITED", commercial: "Romeo", source: "Terrain", fieldLinkId: "fl1", locationAccuracy: 12 });
    const bad = await request(app).post(`/api/terrain/${TOKEN}/leads`).send({ ...visit, phone: "123" });
    expect(bad.status).toBe(400);
  });

  it("restaurant : créé masqué, avec position, horaires et PIN du gérant", async () => {
    const { app, restaurants, leads } = fake();
    await request(app).post(`/api/terrain/${TOKEN}/leads`).send(visit);
    expect((await request(app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "1234", acceptTerms: true })).status).toBe(400);
    expect((await request(app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "2580" })).status).toBe(400);
    const res = await request(app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "2580", acceptTerms: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: "RESTAURANT", loginPath: "/restaurant/connexion" });
    const r = restaurants.at(-1)!;
    expect(r).toMatchObject({ name: "Chez Ama", slug: "chez-ama", phone: "+22890112233", active: false, latitude: 6.13, address: "Bè, face à la pharmacie", subscriptionFee: 15000 });
    expect(await checkPin("2580", r.pinHash as string)).toBe(true);
    expect(leads[0].accountCreatedAt).toBeInstanceOf(Date);
    expect((await request(app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "2580", acceptTerms: true })).status).toBe(409);
  });

  it("restaurant : numéro déjà utilisé par un commerce, refusé", async () => {
    const { app } = fake({ restaurants: [{ phone: "+228 90 11 22 33" }] });
    await request(app).post(`/api/terrain/${TOKEN}/leads`).send(visit);
    expect((await request(app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "2580", acceptTerms: true })).status).toBe(409);
  });

  it("marchand : compte Zedeka et boutique ; numéro déjà client, refusé", async () => {
    const { app, customers, merchants } = fake();
    await request(app).post(`/api/terrain/${TOKEN}/leads`).send({ ...visit, name: "Afi Mode", category: "mode" });
    const res = await request(app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "2580", acceptTerms: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: "MERCHANT", loginPath: "/marchand/connexion?suite=/marchand" });
    expect(customers[0]).toMatchObject({ phone: "+22890112233", name: "Ama Koffi" });
    expect(merchants[0]).toMatchObject({ shopName: "Afi Mode", storeCategory: "mode", pickupLatitude: 6.13, customerId: "c1" });

    const other = fake({ customers: [{ id: "c0", phone: "+22890112233" }] });
    await request(other.app).post(`/api/terrain/${TOKEN}/leads`).send({ ...visit, category: "mode" });
    const taken = await request(other.app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "2580", acceptTerms: true });
    expect(taken.status).toBe(409);
    expect(other.merchants).toHaveLength(0);
  });

  it("entreprise : pas de compte créé ici", async () => {
    const { app } = fake();
    await request(app).post(`/api/terrain/${TOKEN}/leads`).send({ ...visit, category: "entreprise" });
    expect((await request(app).post(`/api/terrain/${TOKEN}/leads/l1/account`).send({ pin: "2580", acceptTerms: true })).status).toBe(400);
  });
});
