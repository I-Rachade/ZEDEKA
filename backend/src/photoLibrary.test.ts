import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { adminPhotoLibraryRouter, defaultOnMenu, fold, librarySyncKey, libraryForLinkRouter, photoLibraryMediaRouter, photoLibrarySyncRouter, usableFor } from "./photoLibrary.js";
import { memoryStore } from "./storage.js";

const SECRET = "secret-de-test";
const KEY = librarySyncKey(SECRET);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
type Row = Record<string, unknown>;

function fake() {
  const rows: Row[] = [];
  let n = 0;
  const pick = (r: Row, select?: Row) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : r);
  const find = (where: Row) => rows.find((r) => (where.slug ? r.slug === where.slug : r.id === where.id));
  const matches = (r: Row, where: Row = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (k === "AND") return (v as Row[]).every((w) => String(r.search).includes(String((w.search as Row).contains)));
      if (v && typeof v === "object" && "not" in (v as Row)) return r[k] !== null && r[k] !== undefined;
      return r[k] === v;
    });
  const settings: { photoSyncKeyHash: string | null } = { photoSyncKeyHash: null };
  const prisma = {
    settings: {
      findFirst: async () => settings,
      upsert: async ({ update }: { update: { photoSyncKeyHash: string } }) => Object.assign(settings, update),
    },
    photoLibraryItem: {
      findUnique: async ({ where, select }: { where: Row; select?: Row }) => {
        const r = find(where);
        return r ? pick(r, select) : null;
      },
      findMany: async ({ where = {}, select, take }: { where?: Row; select?: Row; take?: number }) => rows.filter((r) => matches(r, where)).slice(0, take ?? 1000).map((r) => pick(r, select)),
      count: async ({ where = {} }: { where?: Row }) => rows.filter((r) => matches(r, where)).length,
      groupBy: async () => [],
      create: async ({ data, select }: { data: Row; select?: Row }) => {
        n += 1;
        const row = { id: `0000000${n}-0000-0000-0000-000000000000`, hasImage: false, hasThumb: false, editedAt: null, ...data };
        rows.push(row);
        return pick(row, select);
      },
      update: async ({ where, data, select }: { where: Row; data: Row; select?: Row }) => pick(Object.assign(find(where)!, data), select),
    },
  };
  return { prisma: prisma as unknown as PrismaClient, rows };
}

function app(role = "DIRECTOR") {
  const { prisma, rows } = fake();
  const files = memoryStore();
  const a = express();
  a.use(express.json());
  a.use((_req, res, next) => {
    res.locals.staff = { id: "s1", name: "Emefa", role };
    next();
  });
  a.use("/api", photoLibrarySyncRouter(prisma, { files, adminSecret: SECRET }));
  a.use("/api", photoLibraryMediaRouter({ files }));
  a.use("/api/admin", adminPhotoLibraryRouter(prisma, { adminSecret: SECRET, frontendOrigin: "https://z.test" }));
  a.use(
    "/api",
    libraryForLinkRouter(prisma, {
      files,
      frontendOrigin: "https://z.test",
      linkOf: async (token, res) => {
        if (token !== "ok") {
          res.status(404).json({ error: "Lien d'édition introuvable" });
          return null;
        }
        return { restaurantId: "r1", restaurant: { name: "Akif Fast Food" } };
      },
    }),
  );
  return { a, rows, files };
}

async function add(a: express.Express, slug: string, body: Row) {
  await request(a).put(`/api/photo-library-sync/item?slug=${slug}`).set("X-Library-Key", KEY).send(body).expect(200);
  await request(a).put(`/api/photo-library-sync/image?slug=${slug}&hash=abcdef12`).set("X-Library-Key", KEY).set("Content-Type", "image/jpeg").send(JPEG).expect(200);
}

describe("bibliothèque photos", () => {
  it("met toute nouvelle photo sur la carte (choix de la direction)", () => {
    expect(defaultOnMenu("commons", "CC BY-SA 4.0")).toBe(true);
    expect(defaultOnMenu("tiktok", "image de tiers, usage interne")).toBe(true);
  });

  it("une photo retirée de la carte reste utilisable pour son propre restaurant seulement", () => {
    expect(usableFor({ origin: "zedeka", onMenu: false, restaurant: "AKIF FAST FOOD" }, "Akif Fast Food")).toBe(true);
    expect(usableFor({ origin: "zedeka", onMenu: false, restaurant: "La Terrazza" }, "Akif Fast Food")).toBe(false);
    expect(usableFor({ origin: "tiktok", onMenu: false, restaurant: null }, "Akif Fast Food")).toBe(false);
    expect(usableFor({ origin: "tiktok", onMenu: true, restaurant: null }, "Akif Fast Food")).toBe(true);
    expect(fold("  Bœuf  Épicé ")).toBe("bœuf epice");
  });

  it("refuse la synchronisation sans la bonne clé", async () => {
    const { a } = app();
    await request(a).get("/api/photo-library-sync").expect(401);
    await request(a).get("/api/photo-library-sync").set("X-Library-Key", "mauvaise").expect(401);
    await request(a).get("/api/photo-library-sync").set("X-Library-Key", KEY).expect(200);
  });

  it("garde la description corrigée dans l'admin à la synchronisation suivante", async () => {
    const { a, rows } = app();
    await add(a, "commons/123", { name: "Poulet yassa", description: "Poulet aux oignons", licence: "CC BY-SA 4.0" });
    const id = rows[0].id as string;
    expect(rows[0]).toMatchObject({ hasImage: true, hash: "abcdef12", onMenu: true });
    const edited = await request(a).patch(`/api/admin/photo-library/${id}`).send({ description: "Poulet mariné au citron et aux oignons" }).expect(200);
    expect(edited.body).toMatchObject({ editedBy: "Emefa", imageUrl: `https://z.test/api/media/photo-library/${id}.jpg` });
    const again = await request(a).put("/api/photo-library-sync/item?slug=commons/123").set("X-Library-Key", KEY).send({ name: "Poulet yassa", description: "Ancienne" }).expect(200);
    expect(again.body.kept).toBe(true);
    expect(rows[0].description).toBe("Poulet mariné au citron et aux oignons");
    const state = await request(a).get("/api/photo-library-sync").set("X-Library-Key", KEY).expect(200);
    expect(state.body.items[0]).toMatchObject({ slug: "commons/123", description: "Poulet mariné au citron et aux oignons", hash: "abcdef12" });
  });

  it("laisse l'équipe retirer une photo de la carte", async () => {
    const { a, rows } = app();
    await add(a, "tiktok/aidysfood-51", { name: "Garba" });
    expect(rows[0].onMenu).toBe(true);
    await request(a).patch(`/api/admin/photo-library/${rows[0].id}`).send({ onMenu: false }).expect(200);
    expect(rows[0].onMenu).toBe(false);
  });

  it("copie la photo choisie par l'opérateur dans les photos du restaurant", async () => {
    const { a, rows, files } = app();
    await add(a, "commons/1", { name: "Poulet braisé", description: "Poulet grillé au feu de bois", licence: "CC0" });
    await add(a, "tiktok/x-1", { name: "Poulet braisé maison" });
    await request(a).patch(`/api/admin/photo-library/${rows[1].id}`).send({ onMenu: false }).expect(200);
    const found = await request(a).get("/api/plats-edition/ok/bibliotheque?q=poulet").expect(200);
    expect(found.body.items.map((i: Row) => [i.name, i.usable])).toEqual([
      ["Poulet braisé", true],
      ["Poulet braisé maison", false],
    ]);
    await request(a).post(`/api/plats-edition/ok/bibliotheque/${rows[1].id}`).expect(403);
    const chosen = await request(a).post(`/api/plats-edition/ok/bibliotheque/${rows[0].id}`).expect(201);
    expect(chosen.body.url).toMatch(/^https:\/\/z\.test\/api\/media\/menu-images\/r1\/[0-9a-f-]{36}\.jpg$/);
    expect(chosen.body.description).toBe("Poulet grillé au feu de bois");
    expect([...files.files.keys()].some((k) => k.startsWith("menu-images/r1/"))).toBe(true);
    await request(a).get("/api/plats-edition/autre/bibliotheque?q=poulet").expect(404);
    const media = await request(a).get(`/api/media/photo-library/${rows[0].id}.jpg`).expect(200);
    expect(media.headers["x-robots-tag"]).toContain("noindex");
  });
});

describe("bibliothèque photos : clé de synchronisation (audit du 15 décembre 2026)", () => {
  it("l'ancienne clé marche jusqu'à ce que le directeur en tire une nouvelle, montrée une seule fois", async () => {
    const { a } = app();
    await request(a).get("/api/photo-library-sync").set("X-Library-Key", KEY).expect(200);
    expect((await request(a).get("/api/admin/photo-library/sync-key").expect(200)).body).toMatchObject({ key: KEY, rotated: false });
    const fresh = (await request(a).post("/api/admin/photo-library/sync-key").expect(200)).body.key as string;
    expect(fresh).toHaveLength(32);
    expect(fresh).not.toBe(KEY);
    await request(a).get("/api/photo-library-sync").set("X-Library-Key", KEY).expect(401);
    await request(a).get("/api/photo-library-sync").set("X-Library-Key", fresh).expect(200);
    expect((await request(a).get("/api/admin/photo-library/sync-key").expect(200)).body).toMatchObject({ key: null, rotated: true });
  });

  it("réservée au directeur", async () => {
    const { a } = app("DEPUTY");
    await request(a).get("/api/admin/photo-library/sync-key").expect(403);
    await request(a).post("/api/admin/photo-library/sync-key").expect(403);
  });
});
