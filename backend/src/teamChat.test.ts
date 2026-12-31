import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { realDb } from "./testing/realDb.js";

// Appli d'équipe, étape 4 : conversation de l'équipe (fil général, fil d'une course, messages automatiques).
const SECRET = "s".repeat(64);
let prisma: PrismaClient;
const app = () => createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });
const asDriver = (id: string) => `Bearer ${issueToken(SECRET, Date.now(), "driver", id)}`;
const asStaff = (id: string) => `Bearer ${issueToken(SECRET, Date.now(), "admin", id)}`;

beforeEach(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.driver.create({ data: { id: "d1", name: "Kofi", phone: "+22890000001", employment: "STAFF", status: "APPROVED", online: true } });
  await prisma.driver.create({ data: { id: "d2", name: "Afi", phone: "+22890000002", employment: "FREELANCE", status: "APPROVED", online: true } });
  await prisma.teamMember.create({ data: { id: "m1", name: "Emefa", email: "emefa@zedeka.tg", passwordHash: bcrypt.hashSync("mot-de-passe-2026", 4), role: "DISPATCHER" } });
  await prisma.teamMember.create({ data: { id: "m2", name: "Taou", email: "taou@zedeka.tg", passwordHash: bcrypt.hashSync("mot-de-passe-2026", 4), role: "VIDEO" } });
  await prisma.order.create({ data: { id: "o1", code: "ZD-0001", zoneId: "z1", driverId: "d1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 500, total: 2500 } });
});

describe("conversation de l'équipe", () => {
  it("le salarié et le bureau écrivent dans le fil de l'équipe", async () => {
    const a = await request(app()).post("/api/livreur/equipe/messages").set("Authorization", asDriver("d1")).send({ channel: "team", body: "J'arrive", quick: true });
    expect(a.status).toBe(200);
    expect(a.body.message).toMatchObject({ author: "driver:d1", authorName: "Kofi", kind: "QUICK" });
    await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m2")).send({ channel: "team", body: "Merci Kofi" });
    const read = await request(app()).get("/api/livreur/equipe/messages?channel=team").set("Authorization", asDriver("d1"));
    expect(read.body.me).toBe("driver:d1");
    expect(read.body.messages.map((m: { body: string }) => m.body)).toEqual(["J'arrive", "Merci Kofi"]);
    expect(read.body.quick.length).toBeGreaterThan(3);
    const after = await request(app()).get(`/api/admin/equipe/messages?channel=team&after=${encodeURIComponent(read.body.messages[0].createdAt)}`).set("Authorization", asStaff("m1"));
    expect(after.body.messages.map((m: { body: string }) => m.body)).toEqual(["Merci Kofi"]);
  });

  it("l'indépendant n'a pas accès", async () => {
    expect((await request(app()).get("/api/livreur/equipe/messages").set("Authorization", asDriver("d2"))).status).toBe(403);
    expect((await request(app()).post("/api/livreur/equipe/messages").set("Authorization", asDriver("d2")).send({ channel: "team", body: "salut" })).status).toBe(403);
    expect((await request(app()).get("/api/livreur/equipe/channels").set("Authorization", asDriver("d2"))).status).toBe(403);
  });

  it("fil d'une course : seulement pour une course qui existe ; listé dans les fils", async () => {
    expect((await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "order:ZD-9999", body: "?" })).status).toBe(404);
    expect((await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "evil", body: "?" })).status).toBe(404);
    expect((await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "order:ZD-0001", body: "Client injoignable ?" })).status).toBe(200);
    const list = await request(app()).get("/api/livreur/equipe/channels").set("Authorization", asDriver("d1"));
    expect(list.body.channels.map((c: { channel: string }) => c.channel)).toEqual(["team", "order:ZD-0001"]);
  });

  it("refuse un message vide ou trop long", async () => {
    expect((await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "team", body: "  " })).status).toBe(400);
    expect((await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "team", body: "x".repeat(501) })).status).toBe(400);
  });

  it("les statuts arrivent en messages automatiques, avec le nom de qui corrige", async () => {
    await request(app()).post("/api/livreur/equipe/status").set("Authorization", asDriver("d1")).send({ status: "TRAFFIC" });
    await request(app()).post("/api/admin/equipe/drivers/d1/status").set("Authorization", asStaff("m1")).send({ status: "BREAKDOWN", note: "pneu" });
    await request(app()).post("/api/admin/equipe/status").set("Authorization", asStaff("m2")).send({ status: "SHOOTING" });
    const read = await request(app()).get("/api/admin/equipe/messages?channel=team").set("Authorization", asStaff("m2"));
    expect(read.body.messages.map((m: { body: string; kind: string }) => [m.kind, m.body])).toEqual([
      ["BOT", "Kofi : Bouchon / retard"],
      ["BOT", "Emefa a mis Kofi : Panne (pneu)"],
      ["BOT", "Taou : En tournage"],
    ]);
  });
});
