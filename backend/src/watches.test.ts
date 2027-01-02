import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { silentNotifier } from "./notify.js";
import { realDb } from "./testing/realDb.js";
import { hashWatchToken } from "./watches.js";
import { channelOf, readLiveTicket } from "./live.js";

// Montres des serveurs (29 décembre 2026), sur une vraie base avec toutes les migrations.
const SECRET = "a".repeat(64);
const PISCINE = "PiscineTab07";
const SALLE = "SalleTable08";

let prisma: PrismaClient;
let app: ReturnType<typeof createApp>;

const auth = (member?: string) => ({ authorization: `Bearer ${issueToken(SECRET, Date.now(), "restaurant", "r1", undefined, member)}` });
const watch = (token: string) => ({ authorization: `Bearer ${token}` });
const admin = { authorization: `Bearer ${issueToken(SECRET, Date.now(), "admin", "admin")}` };

beforeEach(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000000", address: "Bè", zoneId: "z1", openingHours: "[]", watchesEnabled: true } });
  await prisma.restaurant.create({ data: { id: "r2", slug: "autre", name: "Autre", phone: "+22890000001", address: "Bè", zoneId: "z1", openingHours: "[]", watchesEnabled: true } });
  for (const [id, name, role] of [["kossi", "Kossi Agbeko", "WAITER"], ["ama", "Ama Dzifa", "WAITER"], ["caisse", "Afi", "CASHIER"], ["chef", "Mawuli", "MANAGER"]] as const) {
    await prisma.restaurantStaff.create({ data: { id, restaurantId: "r1", name, email: `${id}@chez-ama.tg`, passwordHash: "x", role } });
  }
  await prisma.restaurantStaff.create({ data: { id: "loin", restaurantId: "r2", name: "Loin", email: "loin@autre.tg", passwordHash: "x", role: "WAITER" } });
  await prisma.tableZone.create({ data: { id: "piscine", restaurantId: "r1", name: "Piscine", waiterId: "kossi" } });
  await prisma.tableZone.create({ data: { id: "salle", restaurantId: "r1", name: "Salle", waiterId: "ama" } });
  await prisma.restaurantTable.create({ data: { id: "t7", restaurantId: "r1", number: 7, token: PISCINE, zoneId: "piscine" } });
  await prisma.restaurantTable.create({ data: { id: "t8", restaurantId: "r1", number: 8, token: SALLE, zoneId: "salle" } });
  app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET, secret: SECRET, notifier: silentNotifier } as never);
});

// Montre ajoutée par l'admin Zedeka, attribuée à r1, puis au serveur par le gérant.
async function pairedWatch(waiterId: string | null = "kossi") {
  const created = await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r1", owner: "ZEDEKA" }).expect(201);
  if (waiterId) await request(app).patch(`/api/restaurant/watches/${created.body.id}`).set(auth()).send({ waiterId }).expect(200);
  const paired = await request(app).post("/api/montre/pair").send({ code: created.body.pairingCode, platform: "WEAR_OS" }).expect(200);
  return { id: created.body.id as string, token: paired.body.token as string };
}

describe("montres des serveurs", () => {
  it("batterie faible : le gérant est prévenu une fois, pas en charge, de nouveau après être remontée", async () => {
    const sent: { role: string; subject: string; body: string }[] = [];
    const notifier = { ...silentNotifier, push: async (role: string, subject: string, p: { body: string }) => (sent.push({ role, subject, body: p.body }), 1) };
    app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET, secret: SECRET, notifier } as never);
    const { token } = await pairedWatch();
    const me = (level: string, charging = false) => {
      const r = request(app).get("/api/montre/me").set(watch(token)).set("x-watch-battery", level);
      return (charging ? r.set("x-watch-charging", "1") : r).expect(200);
    };
    const alerts = () => sent.filter((s) => s.role === "restaurant" && s.body.includes("%"));
    await me("45");
    await me("19", true);
    expect(alerts()).toHaveLength(0);
    await me("25");
    await me("18");
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toMatchObject({ subject: "r1" });
    expect(alerts()[0].body).toContain("Montre N° 1 (Kossi) : 18 %");
    await me("17");
    expect(alerts()).toHaveLength(1);
    await me("60", true);
    await me("15");
    expect(alerts()).toHaveLength(2);
  });

  it("module éteint : la page Montres et la montre sont refusées", async () => {
    const { token } = await pairedWatch();
    await prisma.restaurant.update({ where: { id: "r1" }, data: { watchesEnabled: false } });
    const page = await request(app).get("/api/restaurant/watches").set(auth()).expect(403);
    expect(page.body.module).toBe("watchesEnabled");
    await request(app).get("/api/montre/calls").set(watch(token)).expect(403);
  });

  it("gérant et manageuse gèrent les montres ; ni la caissière ni le serveur", async () => {
    await request(app).get("/api/restaurant/watches").set(auth()).expect(200);
    await request(app).get("/api/restaurant/watches").set(auth("chef")).expect(200);
    await request(app).get("/api/restaurant/watches").set(auth("caisse")).expect(403);
    await request(app).get("/api/restaurant/watches").set(auth("kossi")).expect(403);
    await request(app).post("/api/restaurant/watches").set(auth("kossi")).send({ name: "x" }).expect(403);
  });

  it("Zedeka ajoute et numérote ; le restaurant n'ajoute ni ne retire ; la montre affiche son numéro, pas le serveur", async () => {
    await prisma.restaurant.update({ where: { id: "r2" }, data: { watchesEnabled: false } });
    await request(app).post("/api/restaurant/watches").set(auth()).send({ name: "x" }).expect(403);
    const a = await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r1", owner: "ZEDEKA" }).expect(201);
    expect(a.body).toMatchObject({ number: 1, label: "N° 1", owner: "ZEDEKA", restaurant: { id: "r1", name: "Chez Ama" } });
    // Propriétaire obligatoire à l'ajout, corrigeable ensuite.
    await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r1" }).expect(400);
    expect((await request(app).patch(`/api/admin/watches/${a.body.id}`).set(admin).send({ owner: "RESTAURANT" }).expect(200)).body.owner).toBe("RESTAURANT");
    // Achetée par le restaurant : ni passée à un autre restaurant, ni retirée par Zedeka.
    await request(app).patch(`/api/admin/watches/${a.body.id}`).set(admin).send({ restaurantId: "r2" }).expect(409);
    await request(app).delete(`/api/admin/watches/${a.body.id}`).set(admin).expect(409);
    await request(app).patch(`/api/admin/watches/${a.body.id}`).set(admin).send({ owner: "ZEDEKA" }).expect(200);
    const b = await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r2", number: 12, owner: "RESTAURANT" }).expect(201);
    expect(b.body.number).toBe(12);
    // Le module s'allume avec la première montre attribuée.
    expect((await prisma.restaurant.findUniqueOrThrow({ where: { id: "r2" } })).watchesEnabled).toBe(true);
    await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r1", number: 12, owner: "ZEDEKA" }).expect(409);
    expect((await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r1", owner: "ZEDEKA" }).expect(201)).body.number).toBe(13);
    await request(app).delete(`/api/restaurant/watches/${a.body.id}`).set(auth()).expect(403);
    // Le restaurant ne voit que ses montres.
    const mine = await request(app).get("/api/restaurant/watches").set(auth()).expect(200);
    expect(mine.body.watches.map((w: { number: number }) => w.number)).toEqual([1, 13]);

    await request(app).patch(`/api/restaurant/watches/${a.body.id}`).set(auth()).send({ waiterId: "kossi" }).expect(200);
    const pair = await request(app).post("/api/montre/pair").send({ code: a.body.pairingCode }).expect(200);
    expect(pair.body).toMatchObject({ watchName: "N° 1", watchNumber: 1, waiterName: "Kossi Agbeko" });
    const me = await request(app).get("/api/montre/me").set(watch(pair.body.token)).expect(200);
    expect(me.body).toMatchObject({ watchName: "N° 1", watchNumber: 1, waiterName: "Kossi Agbeko" });
    const panel = await request(app).get("/api/restaurant/watches").set(auth()).expect(200);
    expect(panel.body.watches[0]).toMatchObject({ label: "N° 1", waiterName: "Kossi Agbeko" });

    // Passée à un autre restaurant : déconnectée, sans serveur, nouveau code.
    const moved = await request(app).patch(`/api/admin/watches/${a.body.id}`).set(admin).send({ restaurantId: "r2" }).expect(200);
    expect(moved.body).toMatchObject({ restaurant: { id: "r2" }, waiterId: null, paired: false });
    expect(moved.body.pairingCode).toMatch(/^\d{6}$/);
    await request(app).get("/api/montre/me").set(watch(pair.body.token)).expect(401);
    await request(app).patch(`/api/admin/watches/${a.body.id}`).set(admin).send({ number: 13 }).expect(409);
    await request(app).delete(`/api/admin/watches/${a.body.id}`).set(admin).expect(204);
    const all = await request(app).get("/api/admin/watches").set(admin).expect(200);
    expect(all.body.watches.map((w: { number: number }) => w.number)).toEqual([12, 13]);
    expect(all.body.nextNumber).toBe(14);
  });

  it("montre déjà enregistrée sans numéro : elle marche toujours et affiche son nom", async () => {
    const old = await prisma.staffWatch.create({ data: { restaurantId: "r1", name: "Montre bar", waiterId: "ama", pairingCode: "424242", pairingExpiresAt: new Date(Date.now() + 60_000) } });
    const pair = await request(app).post("/api/montre/pair").send({ code: "424242" }).expect(200);
    expect(pair.body).toMatchObject({ watchName: "Montre bar", watchNumber: null });
    expect((await request(app).get("/api/admin/watches").set(admin).expect(200)).body.watches[0].owner).toBeNull();
    await request(app).get("/api/montre/calls").set(watch(pair.body.token)).expect(200);
    const list = await request(app).get("/api/restaurant/watches").set(auth()).expect(200);
    expect(list.body.watches.find((w: { id: string }) => w.id === old.id)).toMatchObject({ label: "Montre bar", waiterName: "Ama Dzifa" });
  });

  it("ajout : code à 6 chiffres ; appairage une seule fois ; seule l'empreinte du jeton est gardée", async () => {
    const created = await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r1", number: 7, owner: "RESTAURANT" }).expect(201);
    expect(created.body.pairingCode).toMatch(/^\d{6}$/);
    expect(created.body.paired).toBe(false);
    const pair = await request(app).post("/api/montre/pair").send({ code: created.body.pairingCode, platform: "WATCH_OS" }).expect(200);
    expect(pair.body).toMatchObject({ watchName: "N° 7", restaurantName: "Chez Ama", waiterName: null });
    await request(app).post("/api/montre/pair").send({ code: created.body.pairingCode }).expect(401);
    const row = await prisma.staffWatch.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(row.tokenHash).toBe(hashWatchToken(pair.body.token));
    expect(row.platform).toBe("WATCH_OS");
    const list = await request(app).get("/api/restaurant/watches").set(auth()).expect(200);
    expect(list.body.watches[0]).toMatchObject({ paired: true, pairingCode: null, platform: "WATCH_OS" });
    expect(JSON.stringify(list.body)).not.toContain(row.tokenHash!);
    expect(list.body.waiters.map((w: { id: string }) => w.id)).toEqual(["ama", "kossi"]);
  });

  it("mode kiosque : code de sortie vu par le gérant ; code faux refusé, 5 erreurs bloquent ; nouveau code", async () => {
    const { token } = await pairedWatch();
    const list = await request(app).get("/api/restaurant/watches").set(auth()).expect(200);
    const code = list.body.exitCode as string;
    expect(code).toMatch(/^\d{6}$/);
    expect((await request(app).get("/api/restaurant/watches").set(auth()).expect(200)).body.exitCode).toBe(code);
    const wrong = code === "000000" ? "111111" : "000000";
    await request(app).post("/api/montre/kiosk/exit").set(watch(token)).send({ code: wrong }).expect(403);
    await request(app).post("/api/montre/kiosk/exit").set(watch(token)).send({ code }).expect(200, { ok: true });
    for (let i = 0; i < 5; i++) await request(app).post("/api/montre/kiosk/exit").set(watch(token)).send({ code: wrong }).expect(403);
    await request(app).post("/api/montre/kiosk/exit").set(watch(token)).send({ code }).expect(429);
    const fresh = await request(app).post("/api/restaurant/watches/exit-code").set(auth()).expect(200);
    expect(fresh.body.exitCode).toMatch(/^\d{6}$/);
    await request(app).post("/api/montre/kiosk/exit").send({ code }).expect(401);
  });

  it("« Dans 2 min » : le client voit l'heure d'arrivée ; « Un collègue » : Ama voit le renfort ; bilan du jour ; batterie", async () => {
    const { token } = await pairedWatch();
    const ama = await pairedWatch("ama");
    // Batterie dite par l'en-tête : le gérant la voit.
    await request(app).get("/api/montre/me").set(watch(token)).set("x-watch-battery", "17").expect(200);
    const list = await request(app).get("/api/restaurant/watches").set(auth()).expect(200);
    expect(list.body.watches.find((w: { waiterId: string }) => w.waiterId === "kossi").battery).toBe(17);

    await request(app).post(`/api/tables/${PISCINE}/call`).send({ kind: "WAITER" }).expect(201);
    const first = (await request(app).get("/api/montre/calls").set(watch(token)).expect(200)).body.calls[0];
    // Ama ne voit pas l'appel de Kossi... jusqu'au « Un collègue ».
    expect((await request(app).get("/api/montre/calls").set(watch(ama.token)).expect(200)).body.calls).toHaveLength(0);
    const help = await request(app).post(`/api/montre/calls/${first.id}/help`).set(watch(token)).expect(200);
    expect(help.body.helpers).toBe(1);
    const amaCalls = (await request(app).get("/api/montre/calls").set(watch(ama.token)).expect(200)).body.calls;
    expect(amaCalls).toHaveLength(1);
    expect(amaCalls[0]).toMatchObject({ tableNumber: 7, help: true });

    await request(app).post(`/api/montre/calls/${first.id}/ack`).set(watch(token)).send({ etaMin: 2 }).expect(204);
    const guest = await request(app).get(`/api/tables/${PISCINE}/call`).expect(200);
    const call = guest.body.call ?? guest.body;
    // Le client ne voit pas le nom : « Votre serveur arrive ».
    expect(call.ackBy).toBeNull();
    expect(new Date(call.etaAt).getTime() - new Date(call.ackAt).getTime()).toBe(120_000);

    const summary = await request(app).get("/api/montre/summary").set(watch(token)).expect(200);
    expect(summary.body.answered).toBe(1);
    expect(summary.body.avgResponseSec).toEqual(expect.any(Number));
    expect((await request(app).get("/api/montre/summary").set(watch(ama.token)).expect(200)).body.answered).toBe(0);
  });

  it("code expiré ou faux : refusé", async () => {
    const created = await request(app).post("/api/admin/watches").set(admin).send({ restaurantId: "r1", owner: "ZEDEKA" }).expect(201);
    await request(app).post("/api/montre/pair").send({ code: "12a456" }).expect(400);
    await prisma.staffWatch.update({ where: { id: created.body.id }, data: { pairingExpiresAt: new Date(Date.now() - 1000) } });
    await request(app).post("/api/montre/pair").send({ code: created.body.pairingCode }).expect(401);
  });

  it("montre sans serveur : rien à montrer ; attribuée à Kossi : ses appels seulement, J'arrive à son nom", async () => {
    const { id, token } = await pairedWatch(null);
    await request(app).post(`/api/tables/${PISCINE}/call`).send({ kind: "WAITER" }).expect(201);
    await request(app).post(`/api/tables/${SALLE}/call`).send({ kind: "BILL", payment: "CASH" }).expect(201);
    const empty = await request(app).get("/api/montre/calls").set(watch(token)).expect(200);
    expect(empty.body).toMatchObject({ calls: [], assigned: false });

    await request(app).patch(`/api/restaurant/watches/${id}`).set(auth("chef")).send({ waiterId: "kossi" }).expect(200);
    const me = await request(app).get("/api/montre/me").set(watch(token)).expect(200);
    expect(me.body).toMatchObject({ waiterName: "Kossi Agbeko", waiterFirstName: "Kossi", restaurantName: "Chez Ama" });
    const calls = await request(app).get("/api/montre/calls").set(watch(token)).expect(200);
    expect(calls.body.calls.map((c: { tableNumber: number }) => c.tableNumber)).toEqual([7]);
    const call = calls.body.calls[0];
    expect(call).toMatchObject({ label: "Appel serveur", mine: true, ring: true });

    await request(app).post(`/api/montre/calls/${call.id}/ack`).set(watch(token)).expect(204);
    const client = await request(app).get(`/api/tables/${PISCINE}/call`).expect(200);
    expect(client.body.call).toMatchObject({ status: "ACK", ackBy: null });
    // Dans l'appli du restaurant, le nom reste visible.
    const panelCalls = await request(app).get("/api/restaurant/table-calls").set(auth()).expect(200);
    expect(JSON.stringify(panelCalls.body)).toContain("Kossi Agbeko");
    await request(app).post(`/api/montre/calls/${call.id}/done`).set(watch(token)).expect(204);
    // L'appel de la table d'Ama n'est pas à Kossi : la montre ne peut pas y répondre.
    const amaCall = await prisma.tableCall.findFirstOrThrow({ where: { tableNumber: 8 } });
    await request(app).post(`/api/montre/calls/${amaCall.id}/ack`).set(watch(token)).expect(404);
    await request(app).post(`/api/montre/calls/${amaCall.id}/send`).set(watch(token)).send({ waiterId: "kossi" }).expect(403);
  });

  it("appel du gérant vers le serveur : la montre le voit sonner, pas celle d'un autre serveur", async () => {
    const { token } = await pairedWatch("kossi");
    const other = await pairedWatch("ama");
    const none = await request(app).get("/api/montre/ringing").set(watch(token)).expect(200);
    expect(none.body).toEqual({ call: null });
    await prisma.directCall.create({
      data: { id: "dc1", line: "owner:r1|staff:kossi", callerParty: "owner:r1", callerUser: "owner", calleeParty: "staff:kossi", status: "RINGING", offer: "" },
    });
    const ringing = await request(app).get("/api/montre/ringing").set(watch(token)).expect(200);
    expect(ringing.body.call).toMatchObject({ id: "dc1", name: "Gérant", peer: "owner:r1" });
    // Décrocher sur la montre : l'offre se lit et la réponse s'envoie sur la ligne du serveur.
    const state = await request(app).get("/api/montre/voice/calls/with/owner:r1").set(watch(token)).expect(200);
    expect(state.body.call).toMatchObject({ id: "dc1", status: "RINGING", mine: false });
    await request(app).get("/api/montre/voice/calls/with/owner:r1/ice").set(watch(token)).expect(200);
    const notMine = await request(app).get("/api/montre/ringing").set(watch(other.token)).expect(200);
    expect(notMine.body).toEqual({ call: null });
    const answered = await request(app).post("/api/montre/voice/calls/with/owner:r1/dc1/answer").set(watch(token)).send({ answer: "v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n" }).expect(200);
    expect(answered.body).toMatchObject({ id: "dc1", status: "ACTIVE" });
    expect((await prisma.directCall.findUniqueOrThrow({ where: { id: "dc1" } })).answeredBy).toMatch(/^watch:/);
    await prisma.directCall.update({ where: { id: "dc1" }, data: { status: "ENDED", endReason: "CANCELLED", endedAt: new Date() } });
    const over = await request(app).get("/api/montre/ringing").set(watch(token)).expect(200);
    expect(over.body).toEqual({ call: null });
  });

  it("attribution : seulement un serveur actif du restaurant", async () => {
    const { id } = await pairedWatch(null);
    await request(app).patch(`/api/restaurant/watches/${id}`).set(auth()).send({ waiterId: "caisse" }).expect(404);
    await request(app).patch(`/api/restaurant/watches/${id}`).set(auth()).send({ waiterId: "loin" }).expect(404);
    await request(app).patch(`/api/restaurant/watches/${id}`).set(auth()).send({ waiterId: "ama" }).expect(200);
    await request(app).patch(`/api/restaurant/watches/${id}`).set(auth()).send({ waiterId: null }).expect(200);
    // Une montre d'un autre restaurant n'existe pas pour celui-ci.
    const other = await prisma.staffWatch.create({ data: { restaurantId: "r2", name: "x" } });
    await request(app).patch(`/api/restaurant/watches/${other.id}`).set(auth()).send({ waiterId: null }).expect(404);
  });

  it("serveur désactivé : la montre attend ; nouveau code ou suppression : ancien jeton refusé", async () => {
    const { id, token } = await pairedWatch("kossi");
    await prisma.restaurantStaff.update({ where: { id: "kossi" }, data: { active: false } });
    expect((await request(app).get("/api/montre/calls").set(watch(token)).expect(200)).body.assigned).toBe(false);
    const fresh = await request(app).post(`/api/restaurant/watches/${id}/code`).set(auth()).expect(200);
    expect(fresh.body).toMatchObject({ paired: false });
    await request(app).get("/api/montre/calls").set(watch(token)).expect(401);
    const again = await request(app).post("/api/montre/pair").send({ code: fresh.body.pairingCode }).expect(200);
    await request(app).delete(`/api/admin/watches/${id}`).set(admin).expect(204);
    await request(app).get("/api/montre/me").set(watch(again.body.token)).expect(401);
    await request(app).get("/api/montre/me").set(watch("pas-un-jeton")).expect(401);
  });
});

describe("temps réel des montres", () => {
  it("ticket : le restaurant et le serveur attribué, rien d'autre", async () => {
    const { token } = await pairedWatch("kossi");
    const res = await request(app).get("/api/montre/realtime").set(watch(token)).expect(200);
    expect(readLiveTicket(res.body.ticket, SECRET)).toEqual(["watch", "restaurant:r1", "restaurant-waiter:kossi"]);
  });

  it("montre sans serveur : le restaurant seulement ; jeton faux : refusé", async () => {
    const { token } = await pairedWatch(null);
    const res = await request(app).get("/api/montre/realtime").set(watch(token)).expect(200);
    expect(readLiveTicket(res.body.ticket, SECRET)).toEqual(["watch", "restaurant:r1"]);
    await request(app).get("/api/montre/realtime").set(watch("x".repeat(43))).expect(401);
  });

  it("une notification au serveur réveille sa montre (canal valide)", () => {
    expect(channelOf("restaurant-waiter", "kossi")).toBe("restaurant-waiter:kossi");
  });
});
