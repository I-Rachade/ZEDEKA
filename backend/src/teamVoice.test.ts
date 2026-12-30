import type { PrismaClient } from "@prisma/client";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Notifier } from "./notify.js";
import { checkWav, DEFAULT_QUICK, isFor, KEEP_MS, parseQuick, teamVoiceRouter, type Talker } from "./teamVoice.js";

type Row = Record<string, unknown> & { id: string };

// WAV PCM 16 bits mono de ms millisecondes (silence).
function wav(ms: number, rate = 8000): string {
  const data = Math.round((rate * 2 * ms) / 1000);
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  return b.toString("base64");
}

function setup() {
  let now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const staff: Row[] = [
    { id: "man", name: "Afi Manageuse", role: "MANAGER", active: true, restaurantId: "r1" },
    { id: "c1", name: "Dela Caisse", role: "CASHIER", active: true, restaurantId: "r1" },
    { id: "w1", name: "Kossi Serveur", role: "WAITER", active: true, restaurantId: "r1" },
    { id: "w2", name: "Yawa Serveuse", role: "WAITER", active: true, restaurantId: "r1" },
    { id: "x1", name: "Autre", role: "WAITER", active: true, restaurantId: "r2" },
  ];
  const restaurants: Row[] = [{ id: "r1", teamQuickMessages: null }];
  const notes: Row[] = [];
  const pushes: string[] = [];
  const published: string[][] = [];
  let n = 0;
  const prisma = {
    restaurantStaff: {
      findMany: async ({ where }: { where: { restaurantId: string } }) => staff.filter((m) => m.restaurantId === where.restaurantId && m.active),
    },
    restaurant: {
      findUnique: async ({ where }: { where: { id: string } }) => restaurants.find((r) => r.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(restaurants.find((r) => r.id === where.id)!, data),
    },
    teamVoiceNote: {
      findMany: async ({ where }: { where: { restaurantId: string; createdAt: { gt: Date } } }) =>
        notes
          .filter((x) => x.restaurantId === where.restaurantId && (x.createdAt as Date) > where.createdAt.gt)
          .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime())
          .map(({ audio: _a, ...rest }) => rest),
      findUnique: async ({ where }: { where: { id: string } }) => notes.find((x) => x.id === where.id) ?? null,
      count: async ({ where }: { where: { fromKey: string; createdAt: { gt: Date } } }) => notes.filter((x) => x.fromKey === where.fromKey && (x.createdAt as Date) > where.createdAt.gt).length,
      deleteMany: async ({ where }: { where: { createdAt: { lt: Date } } }) => {
        const keep = notes.filter((x) => (x.createdAt as Date) >= where.createdAt.lt);
        const count = notes.length - keep.length;
        notes.splice(0, notes.length, ...keep);
        return { count };
      },
      create: async ({ data }: { data: Row }) => {
        const row = { id: `note${++n}`, ...data };
        notes.push(row);
        return row;
      },
    },
  } as unknown as PrismaClient;
  const notifier: Notifier = {
    publicKey: "",
    push: async (role, subject) => (pushes.push(`${role}:${subject}`), 1),
    pushMember: async (role, subject, member) => (pushes.push(`${role}:${subject}:${member}`), 1),
    staff: async () => 0,
    sms: async () => {},
  };
  const who: Record<string, Talker> = {
    owner: { restaurantId: "r1", key: "owner", name: "Gérant", role: "OWNER" },
    man: { restaurantId: "r1", key: "staff:man", name: "Afi Manageuse", role: "MANAGER" },
    c1: { restaurantId: "r1", key: "staff:c1", name: "Dela Caisse", role: "CASHIER" },
    w1: { restaurantId: "r1", key: "staff:w1", name: "Kossi Serveur", role: "WAITER" },
    w2: { restaurantId: "r1", key: "staff:w2", name: "Yawa Serveuse", role: "WAITER" },
  };
  const app = express();
  app.use(express.json({ limit: "700kb" }));
  app.use(
    "/talkie",
    (req, res, next) => {
      res.locals.me = who[req.get("x-user") ?? ""] ?? null;
      next();
    },
    teamVoiceRouter(prisma, notifier, (res) => res.locals.me as Talker | null, { publish: (c) => published.push(c), clock: () => now }),
  );
  const as = (user: string) => ({
    get: (path: string) => request(app).get(`/talkie${path}`).set("x-user", user),
    post: (path: string, body: object) => request(app).post(`/talkie${path}`).set("x-user", user).send(body),
    put: (path: string, body: object) => request(app).put(`/talkie${path}`).set("x-user", user).send(body),
  });
  return { as, notes, pushes, published, restaurants, tick: (ms: number) => (now += ms) };
}

describe("talkie entre équipiers", () => {
  it("lit un WAV mono 16 bits et refuse le reste", () => {
    expect(checkWav(Buffer.from(wav(2000), "base64"))).toEqual({ ms: 2000 });
    expect(checkWav(Buffer.from(wav(15_000, 16000), "base64"))).toEqual({ ms: 15_000 });
    expect(checkWav(Buffer.from("pas un son du tout, vraiment pas, non non non"))).toEqual({ error: "Son invalide" });
    expect(checkWav(Buffer.from(wav(20_000), "base64"))).toMatchObject({ error: expect.stringContaining("trop long") });
  });

  it("la caisse va aux caissières, la salle aux serveurs", () => {
    expect(isFor({ fromKey: "owner", toKey: "desk" }, { key: "staff:c1", role: "CASHIER" })).toBe(true);
    expect(isFor({ fromKey: "owner", toKey: "desk" }, { key: "staff:w1", role: "WAITER" })).toBe(false);
    expect(isFor({ fromKey: "owner", toKey: "salle" }, { key: "staff:w1", role: "WAITER" })).toBe(true);
    expect(isFor({ fromKey: "staff:w1", toKey: "salle" }, { key: "staff:w1", role: "WAITER" })).toBe(true);
  });

  it("le serveur envoie un message vocal à la caisse : la caissière le reçoit et l'écoute, pas l'autre serveur", async () => {
    const t = setup();
    const contacts = await t.as("w1").get("/contacts");
    expect(contacts.body.contacts.map((c: { key: string }) => c.key)).toEqual(["owner", "desk", "salle", "staff:man", "staff:c1", "staff:w2"]);
    expect(contacts.body.quick).toEqual(DEFAULT_QUICK);
    const sent = await t.as("w1").post("/", { to: "desk", audio: wav(3000) });
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ mine: true, hasAudio: true, durationMs: 3000, to: { key: "desk", name: "Caisse" } });
    expect(t.pushes).toEqual(["restaurant:r1:c1"]);
    expect(t.published.at(-1)).toEqual(["restaurant:r1"]);

    const inbox = await t.as("c1").get("/");
    expect(inbox.body.notes).toEqual([expect.objectContaining({ id: sent.body.id, mine: false, from: { key: "staff:w1", name: "Kossi Serveur" }, hasAudio: true })]);
    const audio = await t.as("c1").get(`/${sent.body.id}/audio`);
    expect(audio.status).toBe(200);
    expect(audio.headers["content-type"]).toBe("audio/wav");
    expect((await t.as("w2").get("/")).body.notes).toEqual([]);
    expect((await t.as("w2").get(`/${sent.body.id}/audio`)).status).toBe(404);
  });

  it("message rapide à toute la salle : chaque serveur vibre, sauf l'expéditeur", async () => {
    const t = setup();
    const sent = await t.as("w1").post("/", { to: "salle", text: "Viens en cuisine" });
    expect(sent.body).toMatchObject({ text: "Viens en cuisine", hasAudio: false, durationMs: 0 });
    expect(t.pushes).toEqual(["restaurant-waiter:w2"]);
    expect((await t.as("w2").get("/")).body.notes).toHaveLength(1);
  });

  it("le gérant reçoit sur ses appareils à lui", async () => {
    const t = setup();
    await t.as("man").post("/", { to: "owner", text: "J'arrive" });
    expect(t.pushes).toEqual(["restaurant:r1:owner"]);
    expect((await t.as("owner").get("/")).body.notes).toHaveLength(1);
  });

  it("refuse un destinataire d'un autre restaurant, un message vide et un faux son", async () => {
    const t = setup();
    expect((await t.as("w1").post("/", { to: "staff:x1", text: "Salut" })).status).toBe(404);
    expect((await t.as("w1").post("/", { to: "desk" })).status).toBe(400);
    expect((await t.as("w1").post("/", { to: "desk", audio: Buffer.from("faux son qui ne commence pas par RIFF........").toString("base64") })).status).toBe(400);
    expect((await t.as("nobody").get("/")).status).toBe(403);
  });

  it("efface les messages après 12 h", async () => {
    const t = setup();
    await t.as("w1").post("/", { to: "desk", audio: wav(1000) });
    t.tick(KEEP_MS + 1000);
    expect((await t.as("c1").get("/")).body.notes).toEqual([]);
    await t.as("w1").post("/", { to: "desk", text: "Bien reçu" });
    expect(t.notes).toHaveLength(1);
  });

  it("le gérant choisit les messages rapides ; un serveur ne peut pas", async () => {
    const t = setup();
    expect((await t.as("w1").put("/quick", { messages: ["Coucou"] })).status).toBe(403);
    const saved = await t.as("owner").put("/quick", { messages: ["Plat prêt", "Viens vite", "Plat prêt"] });
    expect(saved.body.quick).toEqual(["Plat prêt", "Viens vite"]);
    expect((await t.as("w1").get("/contacts")).body.quick).toEqual(["Plat prêt", "Viens vite"]);
    expect(parseQuick("pas du json")).toEqual(DEFAULT_QUICK);
  });
});
