import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { silentNotifier, type Notifier, type PushPayload } from "./notify.js";
import { restaurantRoleMay } from "./restaurantTeam.js";
import { zoneAvailability, zoneMode } from "./tables.js";
import { realDb } from "./testing/realDb.js";

// Serveurs, services et ouverture par zone (28 décembre 2026), sur une vraie base avec toutes les migrations.
const SECRET = "a".repeat(64);
const SALLE = "SalleTable01";
const PISCINE = "PiscineTab07";
const SEULE = "SansZone0009";

let prisma: PrismaClient;
let pushes: { role: string; subject: string; payload: PushPayload }[];
let devices: Set<string>; // « role:subject » qui ont un appareil abonné
let app: ReturnType<typeof createApp>;

const auth = (member?: string) => ({ authorization: `Bearer ${issueToken(SECRET, Date.now(), "restaurant", "r1", undefined, member)}` });

beforeEach(async () => {
  prisma = await realDb();
  pushes = [];
  devices = new Set(["restaurant:r1", "restaurant-waiter:kossi"]);
  const notifier: Notifier = {
    ...silentNotifier,
    push: async (role, subject, payload) => {
      pushes.push({ role, subject, payload });
      return devices.has(`${role}:${subject}`) ? 1 : 0;
    },
  };
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000000", address: "Bè", zoneId: "z1", openingHours: "[]" } });
  for (const [id, name] of [["kossi", "Kossi Agbeko"], ["ama", "Ama"]]) {
    await prisma.restaurantStaff.create({ data: { id, restaurantId: "r1", name, email: `${id}@chez-ama.tg`, passwordHash: "x", role: "WAITER" } });
  }
  await prisma.tableZone.create({ data: { id: "salle", restaurantId: "r1", name: "Salle" } });
  await prisma.tableZone.create({ data: { id: "piscine", restaurantId: "r1", name: "Piscine", focus: "SERVICE", bellSize: "LARGE", waiterId: "kossi" } });
  await prisma.restaurantTable.create({ data: { id: "t1", restaurantId: "r1", number: 1, token: SALLE, zoneId: "salle" } });
  await prisma.restaurantTable.create({ data: { id: "t7", restaurantId: "r1", number: 7, token: PISCINE, zoneId: "piscine" } });
  await prisma.restaurantTable.create({ data: { id: "t8", restaurantId: "r1", number: 8, token: "PiscineTab08", zoneId: "piscine", waiterId: "ama" } });
  await prisma.restaurantTable.create({ data: { id: "t9", restaurantId: "r1", number: 9, token: SEULE } });
  await prisma.zoneService.create({ data: { id: "glace", zoneId: "piscine", name: "Glaçons", hint: "Un seau", icon: "🧊" } });
  app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET, secret: SECRET, notifier } as never);
});

describe("ouverture d'une zone", () => {
  const r = { active: true, temporarilyClosed: false, closedUntil: null, openingHours: [] };
  const at = new Date("2026-12-28T23:30:00Z"); // lundi 23 h 30 à Lomé
  const zone = (over: object = {}) => ({ name: "Bar", openMode: "FOLLOW", openUntil: null, openingHours: [], ...over });

  it("suit le restaurant, hors service, ouverte restaurant fermé, durée passée, horaires propres", () => {
    const closed = { ...r, temporarilyClosed: true };
    expect(zoneAvailability(r, null, at).open).toBe(true);
    expect(zoneAvailability(closed, null, at).open).toBe(false);
    expect(zoneAvailability(closed, zone(), at).open).toBe(false);
    expect(zoneAvailability(r, zone({ openMode: "CLOSED" }), at)).toEqual({ open: false, reason: "La zone « Bar » est hors service pour le moment." });
    expect(zoneAvailability(closed, zone({ openMode: "OPEN" }), at).open).toBe(true);
    // « Hors service 1 h » passée : la zone suit de nouveau le restaurant.
    const past = zone({ openMode: "CLOSED", openUntil: new Date(at.getTime() - 1000) });
    expect(zoneMode(past, at)).toBe("FOLLOW");
    expect(zoneAvailability(r, past, at).open).toBe(true);
    // Restaurant fermé à 22 h, bar ouvert jusqu'à 2 h.
    const hours = { ...r, openingHours: [{ day: 1, open: "08:00", close: "22:00" }] };
    expect(zoneAvailability(hours, zone(), at).open).toBe(false);
    expect(zoneAvailability(hours, zone({ openingHours: [{ day: 1, open: "18:00", close: "02:00" }] }), at).open).toBe(true);
  });

  it("restaurant fermé : ni appel ni commande depuis la table ; zone ouverte à part : oui", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { temporarilyClosed: true } });
    const get = await request(app).get(`/api/tables/${SALLE}/call`).expect(200);
    expect(get.body).toMatchObject({ open: false, reason: "Le restaurant est momentanément fermé." });
    await request(app).post(`/api/tables/${SALLE}/call`).send({ kind: "WAITER" }).expect(409);
    await request(app).post(`/api/tables/${SEULE}/call`).send({ kind: "WAITER" }).expect(409);
    expect((await request(app).get(`/api/tables/${SALLE}`)).body.availability.open).toBe(false);

    await request(app).patch("/api/restaurant/tables/zones/piscine").set(auth()).send({ openMode: "OPEN", openFor: "1h" }).expect(200);
    expect((await request(app).get(`/api/tables/${PISCINE}`)).body.availability.open).toBe(true);
    await request(app).post(`/api/tables/${PISCINE}/call`).send({ kind: "WAITER" }).expect(201);
  });

  it("zone hors service, restaurant ouvert : pas d'appel ; les autres zones marchent", async () => {
    await request(app).patch("/api/restaurant/tables/zones/salle").set(auth()).send({ openMode: "CLOSED" }).expect(200);
    const res = await request(app).post(`/api/tables/${SALLE}/call`).send({ kind: "WAITER" }).expect(409);
    expect(res.body.error).toBe("La zone « Salle » est hors service pour le moment.");
    await request(app).post(`/api/tables/${PISCINE}/call`).send({ kind: "WAITER" }).expect(201);
  });
});

describe("services de zone et serveur attribué", () => {
  it("la table donne la mise en avant, la taille du bouton, le prénom du serveur et les services", async () => {
    const res = await request(app).get(`/api/tables/${PISCINE}`).expect(200);
    expect(res.body).toMatchObject({ number: 7, zone: "Piscine", focus: "SERVICE", bellSize: "LARGE", waiter: null, hasWaiter: true, services: [{ id: "glace", name: "Glaçons", hint: "Un seau", icon: "🧊" }] });
    // Table 8 : sa serveuse passe avant celle de la zone.
    expect((await request(app).get("/api/tables/PiscineTab08")).body).toMatchObject({ waiter: null, hasWaiter: true });
    expect((await request(app).get(`/api/tables/${SALLE}`)).body).toMatchObject({ focus: "MENU", bellSize: "SMALL", waiter: null, services: [] });
  });

  it("le client demande un service : seul le serveur de la zone sonne ; sans son appareil, tout le restaurant", async () => {
    await request(app).post(`/api/tables/${PISCINE}/call`).send({ kind: "SERVICE", serviceId: "glace", note: "pour 4 verres" }).expect(201);
    expect(pushes).toEqual([{ role: "restaurant-waiter", subject: "kossi", payload: expect.objectContaining({ title: "Table 7", body: "Glaçons : pour 4 verres" }) }]);
    const call = await prisma.tableCall.findFirstOrThrow();
    expect(call).toMatchObject({ kind: "SERVICE", serviceName: "Glaçons", waiterId: "kossi" });

    // Service d'une autre zone : refusé.
    await request(app).post(`/api/tables/${SALLE}/call`).send({ kind: "SERVICE", serviceId: "glace" }).expect(404);

    // Table 8 : Ama n'a pas d'appareil abonné, le restaurant et tous les serveurs sont prévenus.
    pushes = [];
    await request(app).post("/api/tables/PiscineTab08/call").send({ kind: "WAITER" }).expect(201);
    expect(pushes.map((p) => `${p.role}:${p.subject}`).sort()).toEqual(["restaurant-waiter:ama", "restaurant-waiter:ama", "restaurant-waiter:kossi", "restaurant:r1"]);
  });

  it("gérant : ajoute, renomme, range et supprime les services ; règle la zone et le serveur d'une table", async () => {
    const h = auth();
    let res = await request(app).post("/api/restaurant/tables/zones/piscine/services").set(h).send({ name: "Transat", icon: "🏖️" }).expect(201);
    const transat = res.body.zones.find((z: { id: string }) => z.id === "piscine").services.find((s: { name: string }) => s.name === "Transat");
    await request(app).put("/api/restaurant/tables/zones/piscine/services/order").set(h).send({ ids: [transat.id, "glace"] }).expect(200);
    res = await request(app).patch(`/api/restaurant/tables/zones/piscine/services/${transat.id}`).set(h).send({ name: "Transat et parasol" }).expect(200);
    expect(res.body.zones.find((z: { id: string }) => z.id === "piscine").services.map((s: { name: string }) => s.name)).toEqual(["Transat et parasol", "Glaçons"]);
    // Icône : un emoji ou une image envoyée au restaurant ; changer l'icône ne touche ni le nom ni la phrase.
    const image = "https://zedeka.test/api/media/menu-images/r1/0f8fad5b-d9cb-469f-a165-70867728950e.webp";
    const glace = "/api/restaurant/tables/zones/piscine/services/glace";
    res = await request(app).patch(glace).set(h).send({ icon: image }).expect(200);
    expect(res.body.zones.find((z: { id: string }) => z.id === "piscine").services[1]).toMatchObject({ name: "Glaçons", hint: "Un seau", icon: image });
    for (const icon of ["https://ailleurs.test/image.png", "javascript:alert(document.cookie)"]) await request(app).patch(glace).set(h).send({ icon }).expect(400);
    await request(app).delete("/api/restaurant/tables/zones/piscine/services/glace").set(h).expect(200);
    await request(app).post("/api/restaurant/tables/zones/piscine/services").set(h).send({ name: "" }).expect(400);

    res = await request(app).patch("/api/restaurant/tables/zones/salle").set(h).send({ focus: "SERVICE", bellSize: "MEDIUM", waiterId: "ama" }).expect(200);
    expect(res.body.zones.find((z: { id: string }) => z.id === "salle")).toMatchObject({ focus: "SERVICE", bellSize: "MEDIUM", waiterId: "ama" });
    expect(res.body.staff.map((s: { name: string }) => s.name)).toEqual(["Ama", "Kossi Agbeko"]);
    await request(app).patch("/api/restaurant/tables/zones/salle").set(h).send({ waiterId: "inconnu" }).expect(404);
    await request(app).patch("/api/restaurant/tables/t1").set(h).send({ waiterId: "kossi" }).expect(200);
    expect((await prisma.restaurantTable.findUniqueOrThrow({ where: { id: "t1" } })).waiterId).toBe("kossi");
  });
});

describe("rôle serveur", () => {
  it("droits : ses appels, ses tables, « Servie » ; ni caisse, ni carte, ni équipe, ni réglages", () => {
    expect(restaurantRoleMay("WAITER", "GET", "/my-tables")).toBe(true);
    expect(restaurantRoleMay("WAITER", "POST", "/table-calls/c1/ack")).toBe(true);
    expect(restaurantRoleMay("WAITER", "POST", "/orders/o1/status")).toBe(true);
    for (const [m, p] of [["GET", "/orders"], ["POST", "/counter-orders"], ["GET", "/menu"], ["GET", "/team"], ["PATCH", "/settings"], ["GET", "/tables"], ["POST", "/orders/o1/paid"]]) {
      expect(restaurantRoleMay("WAITER", m, p)).toBe(false);
    }
  });

  it("Kossi ne voit que ses tables : appels, commandes à servir ; il ne sert que les siennes", async () => {
    await request(app).post(`/api/tables/${PISCINE}/call`).send({ kind: "WAITER" }).expect(201);
    await request(app).post("/api/tables/PiscineTab08/call").send({ kind: "WAITER" }).expect(201);
    await request(app).post(`/api/tables/${SEULE}/call`).send({ kind: "WAITER" }).expect(201);
    const base = { restaurantId: "r1", zoneId: "z1", customerName: "Afi", customerPhone: "", address: "Sur place", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 0, total: 2000, fulfillment: "PICKUP" as const };
    await prisma.order.create({ data: { ...base, id: "o7", code: "ZD-7", tableNumber: 7, status: "READY" } });
    await prisma.order.create({ data: { ...base, id: "o8", code: "ZD-8", tableNumber: 8, status: "READY" } });

    const k = auth("kossi");
    const mine = await request(app).get("/api/restaurant/my-tables").set(k).expect(200);
    expect(mine.body.tables).toEqual([{ id: "t7", number: 7, zone: "Piscine" }]);
    // Table 7 (la sienne) et table 9 (sans serveur) ; pas la table 8 d'Ama.
    expect(mine.body.calls.map((c: { tableNumber: number }) => c.tableNumber)).toEqual([7, 9]);
    expect(mine.body.orders.map((o: { code: string }) => o.code)).toEqual(["ZD-7"]);

    const pulse = await request(app).get("/api/restaurant/pulse").set(k).expect(200);
    expect(pulse.body.pending).toEqual([]);
    expect(pulse.body.calls).toHaveLength(2);

    const ama = (await prisma.tableCall.findFirstOrThrow({ where: { tableNumber: 8 } })).id;
    await request(app).post(`/api/restaurant/table-calls/${ama}/ack`).set(k).expect(404);
    await request(app).post("/api/restaurant/orders/o8/status").set(k).send({ status: "DELIVERED" }).expect(403);
    await request(app).post("/api/restaurant/orders/o7/status").set(k).send({ status: "PREPARING" }).expect(403);
    await request(app).post("/api/restaurant/orders/o7/status").set(k).send({ status: "DELIVERED" }).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: "o7" } })).status).toBe("DELIVERED");
    await request(app).get("/api/restaurant/team").set(k).expect(403);
    await request(app).get("/api/restaurant/orders").set(k).expect(403);
  });

  it("le gérant ajoute une serveuse ; supprimée, ses tables et zones n'ont plus de serveur", async () => {
    const h = auth();
    const res = await request(app).post("/api/restaurant/team").set(h).send({ name: "Edem", email: "edem@chez-ama.tg", password: "Serveuse-2026!", role: "WAITER" }).expect(201);
    expect(res.body.role).toBe("WAITER");
    const team = await request(app).get("/api/restaurant/team").set(h).expect(200);
    expect(team.body.find((m: { id: string }) => m.id === "kossi")).toMatchObject({ zones: [{ name: "Piscine" }], tables: [] });
    await request(app).delete("/api/restaurant/team/kossi").set(h).expect(204);
    expect((await prisma.tableZone.findUniqueOrThrow({ where: { id: "piscine" } })).waiterId).toBeNull();
  });
});
