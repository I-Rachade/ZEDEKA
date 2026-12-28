import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { silentNotifier, type Notifier, type PushPayload } from "./notify.js";
import { restaurantRoleMay } from "./restaurantTeam.js";
import { CALL_EXPIRE_MS, remindTableCalls } from "./tableCalls.js";
import { realDb } from "./testing/realDb.js";

// Demande sans réponse, relance par étapes (28 décembre 2026, écrans validés par Rachade), sur une vraie base.
// Kossi sert la zone Piscine (table 7), Ama a la table 8 de la Piscine, Yao sert la Salle.
const SECRET = "a".repeat(64);
const T7 = "PiscineTab07";
const MIN = 60_000;

let prisma: PrismaClient;
let notifier: Notifier;
let pushes: { role: string; subject: string; payload: PushPayload }[];
let app: ReturnType<typeof createApp>;
let start: number;

const auth = (member?: string) => ({ authorization: `Bearer ${issueToken(SECRET, Date.now(), "restaurant", "r1", undefined, member)}` });
const at = (min: number) => new Date(start + min * MIN + 5000); // quelques secondes de marge après l'appui
const who = () => pushes.map((p) => `${p.role}:${p.subject} ${p.payload.title}`).sort();
const remind = (min: number) => remindTableCalls(prisma, notifier, at(min));
const ring = () => request(app).post(`/api/tables/${T7}/call`).send({ kind: "SERVICE", serviceId: "glace" }).expect(201);

beforeEach(async () => {
  prisma = await realDb();
  pushes = [];
  notifier = { ...silentNotifier, push: async (role, subject, payload) => (pushes.push({ role, subject, payload }), 1) };
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.restaurant.create({ data: { id: "r1", slug: "le-palmier", name: "Le Palmier", phone: "+22890000000", address: "Bè", zoneId: "z1", openingHours: "[]" } });
  for (const [id, name] of [["kossi", "Kossi Agbeko"], ["ama", "Ama"], ["yao", "Yao"]]) {
    await prisma.restaurantStaff.create({ data: { id, restaurantId: "r1", name, email: `${id}@palmier.tg`, passwordHash: "x", role: "WAITER" } });
  }
  await prisma.tableZone.create({ data: { id: "salle", restaurantId: "r1", name: "Salle", waiterId: "yao" } });
  await prisma.tableZone.create({ data: { id: "piscine", restaurantId: "r1", name: "Piscine", waiterId: "kossi" } });
  await prisma.restaurantTable.create({ data: { id: "t1", restaurantId: "r1", number: 1, token: "SalleTable01", zoneId: "salle" } });
  await prisma.restaurantTable.create({ data: { id: "t7", restaurantId: "r1", number: 7, token: T7, zoneId: "piscine" } });
  await prisma.restaurantTable.create({ data: { id: "t8", restaurantId: "r1", number: 8, token: "PiscineTab08", zoneId: "piscine", waiterId: "ama" } });
  await prisma.zoneService.create({ data: { id: "glace", zoneId: "piscine", name: "Glaçons" } });
  app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET, secret: SECRET, notifier } as never);
  start = Date.now();
});

const callsOf = async (member?: string) => (await request(app).get("/api/restaurant/pulse").set(auth(member)).expect(200)).body.calls;

describe("demande sans réponse", () => {
  it("0 min Kossi, 2 min ses collègues de zone, 4 min le gérant et toute l'équipe", async () => {
    await ring();
    expect(who()).toEqual(["restaurant-waiter:kossi Table 7"]);

    pushes = [];
    await remind(1);
    expect(pushes).toEqual([]);
    expect((await callsOf("ama")).length).toBe(0);

    // 2 min : Ama (même zone) en renfort ; Yao (Salle) et le gérant pas encore.
    await remind(2);
    expect(who()).toEqual(["restaurant-waiter:ama Renfort : Table 7", "restaurant-waiter:kossi Toujours en attente : Table 7"]);
    expect(pushes.find((p) => p.subject === "ama")!.payload.body).toBe("Kossi ne répond pas · Glaçons");
    expect(await callsOf("ama")).toEqual([expect.objectContaining({ tableNumber: 7, help: true, ring: true, waiterName: "Kossi Agbeko" })]);
    expect(await callsOf("yao")).toEqual([]);
    expect(await callsOf()).toEqual([expect.objectContaining({ reminded: true, escalated: false, ring: false })]);
    expect((await request(app).get(`/api/tables/${T7}/call`)).body.call).toMatchObject({ reminded: true, escalated: false });

    // Une seule relance par étape.
    pushes = [];
    await remind(3);
    expect(pushes).toEqual([]);

    // 4 min : le gérant (appareils du restaurant) et tous les serveurs.
    await remind(4);
    expect(who()).toEqual([
      "restaurant-waiter:ama Table 7 attend depuis 4 min",
      "restaurant-waiter:kossi Table 7 attend depuis 4 min",
      "restaurant-waiter:yao Table 7 attend depuis 4 min",
      "restaurant:r1 Table 7 attend depuis 4 min",
    ]);
    expect(await callsOf()).toEqual([expect.objectContaining({ escalated: true, ring: true })]);
    expect(await callsOf("yao")).toEqual([expect.objectContaining({ help: true })]);
    expect((await request(app).get(`/api/tables/${T7}/call`)).body.call).toMatchObject({ escalated: true });

    // Ama y va à la place de Kossi : le client le voit, la sonnerie s'arrête partout.
    const [call] = await callsOf("ama");
    await request(app).post(`/api/restaurant/table-calls/${call.id}/ack`).set(auth("ama")).expect(204);
    expect((await request(app).get(`/api/tables/${T7}/call`)).body.call).toMatchObject({ status: "ACK", ackBy: "Ama", reminded: false });
    expect((await callsOf("kossi"))[0]).toMatchObject({ status: "ACK", ackBy: "Ama", ring: false });
    pushes = [];
    await remind(6);
    expect(pushes).toEqual([]);
  });

  it("un serveur ne prend pas l'appel d'un collègue avant la relance", async () => {
    await ring();
    const call = await prisma.tableCall.findFirstOrThrow();
    await request(app).post(`/api/restaurant/table-calls/${call.id}/ack`).set(auth("ama")).expect(404);
    await remind(2);
    await request(app).post(`/api/restaurant/table-calls/${call.id}/ack`).set(auth("yao")).expect(404);
    await request(app).post(`/api/restaurant/table-calls/${call.id}/ack`).set(auth("ama")).expect(204);
  });

  it("le gérant envoie un serveur : il sonne seul, l'appel devient le sien", async () => {
    await ring();
    await remind(2);
    await remind(4);
    const call = await prisma.tableCall.findFirstOrThrow();
    // Ni un serveur ni la caissière n'envoient quelqu'un.
    expect(restaurantRoleMay("WAITER", "POST", `/table-calls/${call.id}/send`)).toBe(false);
    expect(restaurantRoleMay("CASHIER", "POST", `/table-calls/${call.id}/send`)).toBe(false);
    await request(app).post(`/api/restaurant/table-calls/${call.id}/send`).set(auth()).send({ waiterId: "inconnu" }).expect(404);
    pushes = [];
    await request(app).post(`/api/restaurant/table-calls/${call.id}/send`).set(auth()).send({ waiterId: "yao" }).expect(200);
    expect(who()).toEqual(["restaurant-waiter:yao Envoyé par le gérant : Table 7"]);
    expect(await prisma.tableCall.findFirstOrThrow()).toMatchObject({ waiterId: "yao", sentBy: "le gérant", status: "OPEN" });
    expect(await callsOf("yao")).toEqual([expect.objectContaining({ mine: true, sentBy: "le gérant" })]);
    await request(app).post(`/api/restaurant/table-calls/${call.id}/ack`).set(auth("yao")).expect(204);
    await request(app).post(`/api/restaurant/table-calls/${call.id}/send`).set(auth()).send({ waiterId: "ama" }).expect(409);
  });

  it("un nouvel appui du client ne remet pas le compteur à zéro", async () => {
    await ring();
    await request(app).post(`/api/tables/${T7}/call`).send({ kind: "SERVICE", serviceId: "glace" }).expect(200);
    // Toujours la même attente : la relance tombe à 2 min du premier appui.
    await prisma.tableCall.updateMany({ data: { rungAt: at(1.5) } });
    pushes = [];
    await remind(2);
    expect(who()).toContain("restaurant-waiter:ama Renfort : Table 7");
  });

  it("seul serveur : le gérant est prévenu dès la relance", async () => {
    await prisma.restaurantStaff.updateMany({ where: { id: { in: ["ama", "yao"] } }, data: { active: false } });
    await ring();
    pushes = [];
    await remind(2);
    expect(who()).toEqual(["restaurant-waiter:kossi Toujours en attente : Table 7", "restaurant:r1 Toujours en attente : Table 7"]);
    expect(await callsOf()).toEqual([expect.objectContaining({ escalated: true, ring: true })]);
  });

  it("réglages du gérant : délais, tous les serveurs, relance coupée", async () => {
    const h = auth();
    await request(app).patch("/api/restaurant/settings").set(h).send({ callManagerMin: 2 }).expect(400);
    await request(app).patch("/api/restaurant/settings").set(h).send({ callHelpMin: 1, callManagerMin: 3, callHelpScope: "ALL" }).expect(200);
    expect((await request(app).get("/api/restaurant/me").set(h)).body).toMatchObject({ callHelpMin: 1, callManagerMin: 3, callHelpScope: "ALL" });
    // La manageuse règle aussi ; un serveur non.
    expect(restaurantRoleMay("WAITER", "PATCH", "/settings")).toBe(false);

    await ring();
    pushes = [];
    await remind(1);
    expect(who()).toEqual(["restaurant-waiter:ama Renfort : Table 7", "restaurant-waiter:kossi Toujours en attente : Table 7", "restaurant-waiter:yao Renfort : Table 7"]);

    // Gérant jamais prévenu.
    await request(app).patch("/api/restaurant/settings").set(h).send({ callManagerMin: null }).expect(200);
    pushes = [];
    await remind(10);
    expect(pushes).toEqual([]);

    // Relance coupée : seul le serveur de la table sonne, puis l'appel se ferme au bout de 15 min.
    await request(app).patch("/api/restaurant/settings").set(h).send({ callHelpMin: null }).expect(200);
    await prisma.tableCall.deleteMany();
    await ring();
    pushes = [];
    await remind(5);
    expect(pushes).toEqual([]);
    await remindTableCalls(prisma, notifier, new Date(Date.now() + CALL_EXPIRE_MS + MIN));
    expect((await prisma.tableCall.findFirstOrThrow()).status).toBe("EXPIRED");
  });
});
