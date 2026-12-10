import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { MAX_RESTAURANT_REELS, RESTAURANT_REEL_POSITION, restaurantReelsRouter } from "./routes/reels.js";
import { memoryStore } from "./storage.js";

const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0]);
type Row = { id: string; restaurantId: string | null; title: string; videoUrl: string; posterUrl: string | null; menuItemId: string | null; linkUrl: string | null; position: number; active: boolean; startsAt: Date | null; endsAt: Date | null };

// Faux Prisma : juste ce que l'espace restaurant utilise pour ses vidéos.
function setup() {
  const restaurants = [
    { id: "ama", name: "Chez Ama", slug: "chez-ama", active: true, reelsEnabled: true },
    { id: "kofi", name: "Chez Kofi", slug: "chez-kofi", active: true, reelsEnabled: false },
  ];
  const dishes = [
    { id: "d1", name: "Poulet braisé", price: 3500, available: true, restaurantId: "ama" },
    { id: "d2", name: "Fufu", price: 2000, available: true, restaurantId: "kofi" },
  ];
  const reels: Row[] = [];
  let n = 0;
  const withTarget = (r: Row) => {
    const d = dishes.find((x) => x.id === r.menuItemId);
    const rest = d && restaurants.find((x) => x.id === d.restaurantId)!;
    return { ...r, likeCount: 0, commentCount: 0, createdAt: new Date(), menuItem: d ? { ...d, onSiteOnly: false, restaurant: rest } : null };
  };
  const prisma = {
    restaurant: { findUnique: async ({ where }: { where: { id: string } }) => restaurants.find((r) => r.id === where.id) ?? null },
    menuItem: {
      findFirst: async ({ where }: { where: { id: string; restaurantId: string } }) => dishes.find((d) => d.id === where.id && d.restaurantId === where.restaurantId) ?? null,
      findMany: async ({ where }: { where: { restaurantId: string } }) =>
        dishes.filter((d) => d.restaurantId === where.restaurantId).map((d) => ({ ...d, restaurant: restaurants.find((r) => r.id === d.restaurantId)! })),
    },
    reel: {
      findMany: async ({ where }: { where: { restaurantId: string } }) => reels.filter((r) => r.restaurantId === where.restaurantId).map(withTarget),
      findFirst: async ({ where }: { where: { id: string; restaurantId: string } }) => reels.find((r) => r.id === where.id && r.restaurantId === where.restaurantId) ?? null,
      count: async ({ where }: { where: { restaurantId: string } }) => reels.filter((r) => r.restaurantId === where.restaurantId).length,
      create: async ({ data }: { data: Omit<Row, "id"> }) => {
        const r = { posterUrl: null, menuItemId: null, linkUrl: null, startsAt: null, endsAt: null, ...data, id: `r${++n}` } as Row;
        reels.push(r);
        return r;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(reels.find((r) => r.id === where.id)!, data),
      delete: async ({ where }: { where: { id: string } }) => reels.splice(reels.findIndex((r) => r.id === where.id), 1)[0],
    },
  } as unknown as PrismaClient;
  const files = memoryStore();
  // Restaurant connecté : donné par l'en-tête x-restaurant (la vraie connexion est testée ailleurs).
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.restaurantId = req.header("x-restaurant");
    next();
  });
  app.use(restaurantReelsRouter(prisma, { files, frontendOrigin: "https://zedeka.example" }));
  return { app, reels, restaurants };
}

describe("nouveautés : vidéos publiées par un restaurant", () => {
  it("sans l'accord de l'équipe, le restaurant ne peut rien publier", async () => {
    const { app } = setup();
    await request(app).get("/reels").set("x-restaurant", "kofi").expect(403);
    await request(app).post("/reels/videos").set("x-restaurant", "kofi").set("content-type", "video/mp4").send(MP4).expect(403);
    await request(app).post("/reels").set("x-restaurant", "kofi").send({ title: "Fufu", videoUrl: "https://zedeka.example/v.mp4" }).expect(403);
  });

  it("le restaurant autorisé envoie sa vidéo, la relie à son plat, 10 au plus", async () => {
    const { app, reels } = setup();
    const video = await request(app).post("/reels/videos").set("x-restaurant", "ama").set("content-type", "video/mp4").send(MP4).expect(201);
    const videoUrl = video.body.url as string;
    // Pas le plat d'un autre restaurant, pas de lien externe.
    await request(app).post("/reels").set("x-restaurant", "ama").send({ title: "Fufu", videoUrl, menuItemId: "d2" }).expect(400);
    const created = await request(app).post("/reels").set("x-restaurant", "ama").send({ title: "Poulet braisé", videoUrl, menuItemId: "d1", linkUrl: "https://ailleurs.example", position: 0 }).expect(201);
    expect(created.body).toMatchObject({ restaurantId: "ama", menuItemId: "d1", position: RESTAURANT_REEL_POSITION, linkUrl: null });

    const list = await request(app).get("/reels").set("x-restaurant", "ama").expect(200);
    expect(list.body.max).toBe(MAX_RESTAURANT_REELS);
    expect(list.body.reels[0]).toMatchObject({ title: "Poulet braisé", targetName: "Poulet braisé", order: { href: "/r/chez-ama?plat=d1", sellerHref: "/r/chez-ama" } });

    for (let i = 1; i < MAX_RESTAURANT_REELS; i++) await request(app).post("/reels").set("x-restaurant", "ama").send({ title: `Vidéo ${i}`, videoUrl }).expect(201);
    const over = await request(app).post("/reels").set("x-restaurant", "ama").send({ title: "Une de trop", videoUrl }).expect(400);
    expect(over.body.error).toMatch(/10 vidéos au maximum/);
    expect(reels).toHaveLength(MAX_RESTAURANT_REELS);
  });

  it("le restaurant ne modifie ni ne supprime la vidéo d'un autre", async () => {
    const { app, reels, restaurants } = setup();
    restaurants[1].reelsEnabled = true;
    const { body } = await request(app).post("/reels").set("x-restaurant", "ama").send({ title: "Poulet braisé", videoUrl: "https://zedeka.example/v.mp4" }).expect(201);
    await request(app).patch(`/reels/${body.id}`).set("x-restaurant", "kofi").send({ active: false }).expect(404);
    await request(app).delete(`/reels/${body.id}`).set("x-restaurant", "kofi").expect(404);
    await request(app).patch(`/reels/${body.id}`).set("x-restaurant", "ama").send({ active: false }).expect(200);
    expect(reels[0].active).toBe(false);
    await request(app).delete(`/reels/${body.id}`).set("x-restaurant", "ama").expect(204);
    expect(reels).toHaveLength(0);
  });
});
