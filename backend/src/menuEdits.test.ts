import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { adminMenuEditRouter, changedFields, isMenuEditToken, menuEditPublicRouter, newMenuEditToken } from "./menuEdits.js";
import { memoryStore } from "./storage.js";

const TOKEN = "abcdefghijklmnopqrstuvwx";
type Row = Record<string, unknown>;
const matches = (row: Row, where: Row = {}) =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && "in" in (v as Row)) return ((v as { in: unknown[] }).in).includes(row[k]);
    return row[k] === v;
  });

function fake(opts: { ended?: boolean } = {}) {
  const restaurant = { id: "r1", name: "Akif Fast Food", logoUrl: null, deletedAt: null };
  const links: Row[] = [{ id: "l1", token: TOKEN, restaurantId: "r1", name: "Emefa", createdBy: "Direction", createdAt: new Date(), endedAt: opts.ended ? new Date() : null }];
  const items: Row[] = [
    { id: "i1", restaurantId: "r1", category: "Burgers", name: "Hamburger", description: "Pain, steak", price: 2500, imageUrl: null, imageUrls: [], available: true, sortOrder: 0 },
    { id: "i2", restaurantId: "r1", category: "Burgers", name: "Chawarma", description: null, price: 2000, imageUrl: null, imageUrls: [], available: true, sortOrder: 1 },
    { id: "x1", restaurantId: "r2", category: "Autre", name: "Ailleurs", description: null, price: 100, imageUrl: null, imageUrls: [], available: true, sortOrder: 0 },
  ];
  const proposals: Row[] = [];
  const prisma = {
    menuEditLink: {
      findUnique: async ({ where }: { where: { token?: string; id?: string } }) => {
        const l = links.find((x) => (where.token ? x.token === where.token : x.id === where.id));
        return l ? { ...l, restaurant } : null;
      },
      findMany: async ({ where }: { where: Row }) => links.filter((l) => matches(l, where)),
      create: async ({ data }: { data: Row }) => {
        const row = { id: `l${links.length + 1}`, createdAt: new Date(), endedAt: null, ...data };
        links.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(links.find((l) => l.id === where.id)!, data),
    },
    menuItem: {
      findMany: async ({ where }: { where: Row }) => items.filter((i) => matches(i, where)),
      findFirst: async ({ where }: { where: Row }) => items.find((i) => matches(i, where)) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(items.find((i) => i.id === where.id)!, data),
    },
    menuEditProposal: {
      findMany: async ({ where, include }: { where: Row; include?: unknown }) =>
        proposals
          .filter((p) => matches(p, where))
          .map((p) => (include ? { ...p, link: { name: links.find((l) => l.id === p.linkId)!.name }, menuItem: items.find((i) => i.id === p.menuItemId) } : p)),
      upsert: async ({ where, create, update }: { where: { linkId_menuItemId: Row }; create: Row; update: Row }) => {
        const found = proposals.find((p) => matches(p, where.linkId_menuItemId));
        if (found) return Object.assign(found, update);
        const row = { id: `p${proposals.length + 1}`, updatedAt: new Date(), ...create };
        proposals.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(proposals.find((p) => p.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = proposals.filter((p) => matches(p, where));
        rows.forEach((p) => Object.assign(p, data));
        return { count: rows.length };
      },
      deleteMany: async ({ where }: { where: Row }) => {
        const keep = proposals.filter((p) => !matches(p, where));
        const count = proposals.length - keep.length;
        proposals.splice(0, proposals.length, ...keep);
        return { count };
      },
      groupBy: async () => [],
    },
    restaurant: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "r1" ? restaurant : null) },
  } as unknown as PrismaClient;
  const app = express();
  app.use(express.json());
  app.use("/api", menuEditPublicRouter(prisma, { files: memoryStore(), frontendOrigin: "https://zedeka.test" }));
  app.use("/api/admin", adminMenuEditRouter(prisma, { frontendOrigin: "https://zedeka.test" }));
  return { app, items, proposals, links };
}

const photo = "https://zedeka.test/api/media/menu-images/r1/a.webp";

describe("liens d'édition de la carte", () => {
  it("jeton et champs changés", () => {
    expect(isMenuEditToken(newMenuEditToken())).toBe(true);
    const item = { name: "A", description: null, imageUrl: null, imageUrls: [] };
    expect(changedFields(item, { ...item })).toEqual([]);
    expect(changedFields(item, { ...item, description: "Bon", imageUrls: [photo] })).toEqual(["description", "imageUrls"]);
  });

  it("lien inconnu ou terminé : refusé", async () => {
    expect((await request(fake().app).get("/api/plats-edition/zzzzzzzzzzzzzzzzzzzzzzzz")).status).toBe(404);
    expect((await request(fake({ ended: true }).app).get(`/api/plats-edition/${TOKEN}`)).status).toBe(410);
  });

  it("l'opérateur voit les plats en ligne de son restaurant seulement", async () => {
    const res = await request(fake().app).get(`/api/plats-edition/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.operator).toBe("Emefa");
    expect(res.body.items.map((i: Row) => i.id)).toEqual(["i1", "i2"]);
  });

  it("brouillon : la carte en ligne ne change pas ; sans changement, rien n'est gardé", async () => {
    const { app, items, proposals } = fake();
    const save = await request(app).put(`/api/plats-edition/${TOKEN}/items/i2`).send({ name: "Chawarma poulet", description: "Poulet grillé, frites", imageUrl: photo });
    expect(save.status).toBe(200);
    expect(save.body.proposal.status).toBe("DRAFT");
    expect(items[1]).toMatchObject({ name: "Chawarma", description: null, imageUrl: null });
    // Plat d'un autre restaurant : refusé.
    expect((await request(app).put(`/api/plats-edition/${TOKEN}/items/x1`).send({ name: "Pirate" })).status).toBe(404);
    // Aucun changement : la proposition du plat est retirée.
    await request(app).put(`/api/plats-edition/${TOKEN}/items/i1`).send({ name: "Hamburger", description: "Pain, steak" });
    expect(proposals).toHaveLength(1);
    // Lien de photo non https : refusé.
    expect((await request(app).put(`/api/plats-edition/${TOKEN}/items/i1`).send({ name: "Hamburger", imageUrl: "javascript:alert(1)" })).status).toBe(400);
  });

  it("envoi à l'équipe, revue avant / après, puis « Appliquer » met la carte à jour", async () => {
    const { app, items, proposals } = fake();
    expect((await request(app).post(`/api/plats-edition/${TOKEN}/submit`)).status).toBe(400);
    await request(app).put(`/api/plats-edition/${TOKEN}/items/i2`).send({ name: "Chawarma poulet", description: "Poulet grillé, frites", imageUrl: photo, note: "Photo prise ce matin" });
    await request(app).put(`/api/plats-edition/${TOKEN}/items/i1`).send({ name: "Hamburger", description: "Pain brioché, steak, cheddar" });
    const sent = await request(app).post(`/api/plats-edition/${TOKEN}/submit`);
    expect(sent.body.sent).toBe(2);

    const review = await request(app).get("/api/admin/restaurants/r1/menu-edits");
    expect(review.body).toHaveLength(2);
    const chawarma = review.body.find((p: Row) => (p.before as Row).id === "i2");
    expect(chawarma).toMatchObject({ operator: "Emefa", note: "Photo prise ce matin", changes: ["name", "description", "imageUrl"] });
    expect(chawarma.before.name).toBe("Chawarma");

    // Refus de l'un, application de l'autre.
    const burger = review.body.find((p: Row) => (p.before as Row).id === "i1");
    expect((await request(app).post("/api/admin/restaurants/r1/menu-edits/reject").send({ ids: [burger.id] })).body.rejected).toBe(1);
    const applied = await request(app).post("/api/admin/restaurants/r1/menu-edits/apply").send({ ids: [chawarma.id, burger.id] });
    expect(applied.body.applied).toBe(1);
    expect(items[1]).toMatchObject({ name: "Chawarma poulet", description: "Poulet grillé, frites", imageUrl: photo });
    expect(items[0].description).toBe("Pain, steak");
    expect(proposals.map((p) => p.status).sort()).toEqual(["APPLIED", "REJECTED"]);
    // Un autre restaurant ne peut pas appliquer ces propositions.
    expect((await request(app).post("/api/admin/restaurants/r2/menu-edits/apply").send({ ids: [chawarma.id] })).body.applied).toBe(0);
  });

  it("admin : créer puis terminer un lien", async () => {
    const { app, links } = fake();
    expect((await request(app).post("/api/admin/restaurants/r1/menu-edit-links").send({ name: "" })).status).toBe(400);
    const res = await request(app).post("/api/admin/restaurants/r1/menu-edit-links").send({ name: "Secrétaire Taou" });
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/^https:\/\/zedeka\.test\/edition-plats\/[A-Za-z0-9_-]{24}$/);
    expect((await request(app).post(`/api/admin/menu-edit-links/${res.body.id}/end`)).status).toBe(200);
    expect(links.find((l) => l.id === res.body.id)!.endedAt).toBeTruthy();
  });

  it("photo envoyée depuis le lien : rangée avec les photos du restaurant", async () => {
    const { app } = fake();
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const res = await request(app).post(`/api/plats-edition/${TOKEN}/images`).set("Content-Type", "image/jpeg").send(jpeg);
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/^https:\/\/zedeka\.test\/api\/media\/menu-images\/r1\//);
  });
});
