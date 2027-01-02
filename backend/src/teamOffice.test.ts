import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { readLiveTicket } from "./live.js";
import { createApp } from "./app.js";
import type { Notifier } from "./notify.js";
import { memoryStore } from "./storage.js";
import { realDb } from "./testing/realDb.js";

// Appli Zedeka Équipe, onglet Bureau : connexion sans Cloudflare Access, limitée à Qui fait quoi, messages et appels.
const SECRET = "s".repeat(64);
let prisma: PrismaClient;
const notifier: Notifier = { publicKey: "", push: async () => 1, staff: async () => 0, sms: async () => {} };
const files = memoryStore();
// Access exigé sur l'admin : la connexion Bureau doit marcher quand même, l'admin non.
const app = () =>
  createApp(prisma, {
    frontendOrigin: "",
    zedekaWhatsapp: "",
    adminPassword: "un-mot-de-passe-solide",
    adminSecret: SECRET,
    notifier,
    files,
    access: { config: { teamDomain: "https://zedeka.cloudflareaccess.com", aud: "aud" }, required: true, emails: ["direction@zedeka.tg"] },
  });

beforeEach(async () => {
  prisma = await realDb();
  await prisma.teamMember.create({ data: { id: "m1", name: "Emefa", email: "emefa@zedeka.tg", passwordHash: bcrypt.hashSync("mot-de-passe-2026", 4), role: "DISPATCHER" } });
  await prisma.teamMember.create({ data: { id: "m3", name: "Ancien", email: "ancien@zedeka.tg", passwordHash: bcrypt.hashSync("mot-de-passe-2026", 4), role: "DISPATCHER", active: false } });
});

const login = async (email = "emefa@zedeka.tg", password = "mot-de-passe-2026") => request(app()).post("/api/bureau/login").send({ email, password });

describe("appli Équipe : onglet Bureau", () => {
  it("connexion avec le compte de l'équipe, sans Cloudflare Access", async () => {
    const res = await login();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "Emefa", role: "DISPATCHER" });
    const auth = `Bearer ${res.body.token}`;
    const me = await request(app()).get("/api/bureau/me").set("Authorization", auth);
    expect(me.body).toEqual({ id: "m1", name: "Emefa", role: "DISPATCHER" });
    const board = await request(app()).get("/api/bureau/equipe").set("Authorization", auth);
    expect(board.status).toBe(200);
    expect(board.body.me.subject).toBe("staff:m1");
    // Temps réel : son propre canal, pas celui de toute l'équipe.
    const live = await request(app()).get("/api/bureau/equipe/realtime").set("Authorization", auth);
    expect(readLiveTicket(live.body.ticket, SECRET)).toEqual(["admin:m1"]);
    const sent = await request(app()).post("/api/bureau/equipe/messages").set("Authorization", auth).send({ channel: "team", body: "Bonjour l'équipe" });
    expect(sent.status).toBe(200);
    expect(sent.body.message).toMatchObject({ author: "staff:m1", authorName: "Emefa" });
    expect((await request(app()).get("/api/bureau/calls/log").set("Authorization", auth)).status).toBe(200);
  });

  it("refuse un mauvais mot de passe et un compte désactivé", async () => {
    expect((await login("emefa@zedeka.tg", "faux")).status).toBe(401);
    expect((await login("ancien@zedeka.tg")).status).toBe(401);
    expect((await login("inconnu@zedeka.tg")).status).toBe(401);
  });

  it("le jeton Bureau n'ouvre rien d'autre", async () => {
    const auth = `Bearer ${(await login()).body.token}`;
    // Hors des pages de l'appli Équipe, même sous /api/bureau.
    expect((await request(app()).get("/api/bureau/orders").set("Authorization", auth)).status).toBe(403);
    // L'API admin : Access exigé, et le jeton n'a pas le rôle admin.
    expect((await request(app()).get("/api/admin/equipe").set("Authorization", auth)).status).not.toBe(200);
    expect((await request(app()).get("/api/admin/me").set("Authorization", auth)).status).not.toBe(200);
    // Ni l'appli livreur.
    expect((await request(app()).get("/api/livreur/equipe").set("Authorization", auth)).status).toBe(401);
  });

  it("sans jeton, ou avec un compte désactivé depuis, l'accès est fermé", async () => {
    expect((await request(app()).get("/api/bureau/equipe")).status).toBe(401);
    const auth = `Bearer ${(await login()).body.token}`;
    await prisma.teamMember.update({ where: { id: "m1" }, data: { active: false } });
    expect((await request(app()).get("/api/bureau/equipe").set("Authorization", auth)).status).toBe(401);
  });
});
