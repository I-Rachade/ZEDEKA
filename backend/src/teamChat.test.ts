import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import type { Notifier, PushPayload } from "./notify.js";
import { memoryStore } from "./storage.js";
import { realDb } from "./testing/realDb.js";

// Appli d'équipe, étape 4 : conversation de l'équipe (fil général, fil d'une course, messages automatiques).
const SECRET = "s".repeat(64);
let prisma: PrismaClient;
let pushes: { role: string; subject: string; payload: PushPayload }[] = [];
const notifier: Notifier = {
  publicKey: "",
  push: async (role, subject, payload) => {
    pushes.push({ role, subject, payload });
    return 1;
  },
  staff: async () => 0,
  sms: async () => {},
};
const files = memoryStore();
const app = () => createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET, notifier, files });
const asDriver = (id: string) => `Bearer ${issueToken(SECRET, Date.now(), "driver", id)}`;
const asStaff = (id: string) => `Bearer ${issueToken(SECRET, Date.now(), "admin", id)}`;

beforeEach(async () => {
  prisma = await realDb();
  pushes = [];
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

  it("message privé : seulement les deux personnes ; notification à l'autre", async () => {
    const contacts = await request(app()).get("/api/livreur/equipe/contacts").set("Authorization", asDriver("d1"));
    const emefa = contacts.body.contacts.find((c: { name: string }) => c.name === "Emefa");
    expect(emefa.channel).toBe("dm:driver:d1~staff:m1");
    expect(contacts.body.contacts.map((c: { name: string }) => c.name)).not.toContain("Afi"); // indépendante
    const sent = await request(app()).post("/api/livreur/equipe/messages").set("Authorization", asDriver("d1")).send({ channel: emefa.channel, body: "Je peux passer au bureau ?" });
    expect(sent.status).toBe(200);
    expect(pushes).toEqual([{ role: "admin", subject: "m1", payload: expect.objectContaining({ title: "Kofi", body: "Je peux passer au bureau ?" }) }]);
    expect((await request(app()).get(`/api/admin/equipe/messages?channel=${emefa.channel}`).set("Authorization", asStaff("m1"))).body.messages).toHaveLength(1);
    // Taou n'est pas dans ce fil.
    expect((await request(app()).get(`/api/admin/equipe/messages?channel=${emefa.channel}`).set("Authorization", asStaff("m2"))).status).toBe(404);
    expect((await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m2")).send({ channel: emefa.channel, body: "?" })).status).toBe(404);
    // Fil privé vers une indépendante : refusé.
    expect((await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "dm:driver:d2~staff:m1", body: "?" })).status).toBe(404);
    const list = await request(app()).get("/api/admin/equipe/channels").set("Authorization", asStaff("m1"));
    expect(list.body.channels[1]).toMatchObject({ channel: emefa.channel, title: "Kofi", private: true });
  });

  it("photo : rangée dans le stockage et lue seulement avec l'accès au fil", async () => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const sent = await request(app()).post("/api/livreur/equipe/messages").set("Authorization", asDriver("d1")).send({ channel: "order:ZD-0001", kind: "PHOTO", data: png.toString("base64"), contentType: "image/png" });
    expect(sent.status).toBe(200);
    expect(sent.body.message).toMatchObject({ kind: "PHOTO", hasFile: true });
    const file = await request(app()).get(`/api/admin/equipe/messages/${sent.body.message.id}/file`).set("Authorization", asStaff("m2"));
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toContain("image/png");
    expect((await request(app()).get(`/api/livreur/equipe/messages/${sent.body.message.id}/file`).set("Authorization", asDriver("d2"))).status).toBe(403);
    expect(pushes.map((p) => p.subject).sort()).toEqual(["m1", "m2"]);
    expect(pushes[0].payload.body).toBe("📷 Photo");
    const bad = await request(app()).post("/api/livreur/equipe/messages").set("Authorization", asDriver("d1")).send({ channel: "team", kind: "PHOTO", data: "AAAA", contentType: "application/pdf" });
    expect(bad.status).toBe(400);
  });

  it("message vocal et position partagée", async () => {
    const voice = await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "team", kind: "VOICE", data: Buffer.from("son").toString("base64"), contentType: "audio/webm;codecs=opus", durationMs: 4200 });
    expect(voice.status).toBe(200);
    expect(voice.body.message).toMatchObject({ kind: "VOICE", durationMs: 4200, fileType: "audio/webm" });
    const tooLong = await request(app()).post("/api/admin/equipe/messages").set("Authorization", asStaff("m1")).send({ channel: "team", kind: "VOICE", data: "AAAA", contentType: "audio/webm", durationMs: 90_000 });
    expect(tooLong.status).toBe(400);
    const here = await request(app()).post("/api/livreur/equipe/messages").set("Authorization", asDriver("d1")).send({ channel: "team", kind: "LOCATION", latitude: 6.13, longitude: 1.22 });
    expect(here.body.message).toMatchObject({ kind: "LOCATION", latitude: 6.13, longitude: 1.22 });
    expect((await request(app()).post("/api/livreur/equipe/messages").set("Authorization", asDriver("d1")).send({ channel: "team", kind: "LOCATION" })).status).toBe(400);
  });
});
