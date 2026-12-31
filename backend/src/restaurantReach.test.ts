import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { endLateCall, escalateUnanswered } from "./alerts.js";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { silentNotifier, type Notifier, type PushPayload } from "./notify.js";
import { markSeen, reachOf, staffNewOrder, type ReachRow } from "./restaurantReach.js";
import { realDb } from "./testing/realDb.js";

// Joignable = écran vu depuis moins de 10 min ou notifications actives, pas seulement « a des identifiants ». Le 24
// décembre 2026, les 3 seules commandes annulées l'avaient été chez des restaurants qui avaient un accès.
const MIN = 60_000;
const NOW = new Date(Date.UTC(2026, 11, 24, 19));
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MIN);

let prisma: PrismaClient;
let sent: PushPayload[];
let sms: { phone: string; text: string }[];
let pushed: { role: string; subject: string; payload: PushPayload }[];
let notifier: Notifier;
const normal = (code: string): PushPayload => ({ title: `Commande ${code}`, body: "Chez Ama · 2 500 F", url: `/admin/commandes/${code}`, tag: `order-${code}` });
let n = 0;
// Commande en attente créée à `createdAt`, annoncée à l'équipe comme le font les routes de commande.
async function order(createdAt = NOW, announce = true) {
  n++;
  const o = await prisma.order.create({
    data: { code: `ZD-${n}`, restaurantId: "r1", zoneId: "z1", customerName: "Afi", customerPhone: "+22891000000", address: "Bè", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 500, total: 2500, status: "PENDING", createdAt },
  });
  if (announce) await staffNewOrder(prisma, notifier, "r1", o, normal(o.code), createdAt);
  return o;
}
const flagged = async (id: string) => (await prisma.order.findUniqueOrThrow({ where: { id } })).alertedAdminAt;

beforeEach(async () => {
  prisma = await realDb();
  n = 0;
  sent = [];
  sms = [];
  pushed = [];
  notifier = { ...silentNotifier, push: async (role, subject, payload) => (pushed.push({ role, subject, payload }), 1), staff: async (_c, p) => (sent.push(p), 1), sms: async (phone, text) => void sms.push({ phone, text }) };
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000000", address: "Bè", zoneId: "z1", openingHours: "[]" } });
});

describe("joignable", () => {
  const row = (over: Partial<ReachRow> = {}): ReachRow => ({ ownerEmail: null, ownerPasswordHash: null, pinHash: "x", lastSeenAt: null, staff: [], ...over });

  it("sans accès : jamais joignable, même avec un écran vu", () => {
    expect(reachOf(row({ pinHash: null, lastSeenAt: ago(1) }), ago(60), NOW)).toMatchObject({ hasAccess: false, reachable: false });
  });

  it("avec accès : écran vu depuis moins de 10 min, ou notifications de moins de 30 jours", () => {
    expect(reachOf(row({ lastSeenAt: ago(9) }), null, NOW)).toMatchObject({ hasAccess: true, reachable: true, notified: false });
    expect(reachOf(row({ lastSeenAt: ago(11) }), null, NOW).reachable).toBe(false);
    expect(reachOf(row(), ago(60 * 24), NOW)).toMatchObject({ reachable: true, notified: true });
    expect(reachOf(row(), ago(60 * 24 * 31), NOW)).toMatchObject({ reachable: false, notified: true });
    // Connexion récente d'un membre de l'équipe : quelqu'un est là.
    expect(reachOf(row({ pinHash: null, staff: [{ lastLoginAt: ago(2) }] }), null, NOW)).toMatchObject({ hasAccess: true, reachable: true, lastSeenAt: ago(2) });
    expect(reachOf(row({ ownerEmail: "a@a.tg", ownerPasswordHash: "x", pinHash: null }), null, NOW).hasAccess).toBe(true);
    expect(reachOf(row({ ownerEmail: "a@a.tg", pinHash: null }), null, NOW).hasAccess).toBe(false);
  });

  it("le pouls note l'heure au plus une fois par minute", async () => {
    await markSeen(prisma, "r1", ago(10));
    await markSeen(prisma, "r1", new Date(ago(10).getTime() + 30_000));
    expect((await prisma.restaurant.findUniqueOrThrow({ where: { id: "r1" } })).lastSeenAt).toEqual(ago(10));
    await markSeen(prisma, "r1", ago(8));
    expect((await prisma.restaurant.findUniqueOrThrow({ where: { id: "r1" } })).lastSeenAt).toEqual(ago(8));
  });
});

describe("nouvelle commande chez un commerce qui ne la verra pas", () => {
  it("sans accès : alarme « Commerce à appeler » avec le numéro, sans SMS « ouvrez votre espace »", async () => {
    const o = await order();
    expect(sent.at(-1)).toMatchObject({ title: "Commerce à appeler : ZD-1", alarm: true, url: "/admin/commandes/ZD-1", tag: "order-ZD-1" });
    expect(sent.at(-1)!.body).toContain("n'a pas d'accès");
    expect(sent.at(-1)!.body).toContain("+22890000000");
    expect(sent.at(-1)!.body).toContain("2 500 F");
    expect(sms).toEqual([]);
    expect(await flagged(o.id)).toEqual(NOW);
  });

  it("accès mais écran fermé sans notifications : alarme avec la durée, et un SMS au commerce", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: "x", lastSeenAt: ago(120) } });
    await order();
    expect(sent.at(-1)).toMatchObject({ title: "Commerce à appeler : ZD-1", alarm: true });
    expect(sent.at(-1)!.body).toContain("fermé depuis 2 h");
    expect(sms).toEqual([{ phone: "+22890000000", text: "Zedeka : nouvelle commande ZD-1. Ouvrez votre espace commerce pour l'accepter." }]);
  });

  it("écran ouvert ou notifications actives : annonce normale, sans alarme", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: "x", lastSeenAt: ago(3) } });
    const a = await order();
    expect(sent.at(-1)).toEqual(normal("ZD-1"));
    expect(await flagged(a.id)).toBeNull();
    await prisma.restaurant.update({ where: { id: "r1" }, data: { lastSeenAt: null } });
    await prisma.pushSubscription.create({ data: { role: "restaurant", subject: "r1", endpoint: "https://fcm.googleapis.com/x", p256dh: "k", auth: "a", createdAt: ago(60) } });
    await order();
    expect(sent.at(-1)).toEqual(normal("ZD-2"));
    expect(sms).toEqual([]);
  });

  it("base indisponible : l'annonce normale part quand même", async () => {
    const broken = { restaurant: { findUnique: async () => { throw new Error("D1"); } }, pushSubscription: { groupBy: async () => [] } } as unknown as PrismaClient;
    await staffNewOrder(broken, notifier, "r1", { id: "x", code: "ZD-1" }, normal("ZD-1"));
    expect(sent).toEqual([normal("ZD-1")]);
  });
});

describe("une seule alarme par commande", () => {
  it("commande déjà signalée à l'arrivée : la relance des 3 min ne sonne pas une 2e fois", async () => {
    await order(ago(5));
    expect(sent).toHaveLength(1);
    await escalateUnanswered(prisma, notifier, NOW);
    expect(sent).toHaveLength(1);
    expect(sms).toEqual([]);
  });

  it("commerce joignable qui ne répond pas : relance à 3 min, avec SMS", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: "x", lastSeenAt: ago(6) } });
    await order(ago(5));
    await escalateUnanswered(prisma, notifier, NOW);
    expect(sent.map((p) => p.title)).toEqual(["Commande ZD-1", "Sans réponse : ZD-1"]);
    expect(sms.map((s) => s.text)).toEqual(["Zedeka : la commande ZD-1 attend votre réponse depuis 3 minutes. Ouvrez votre espace commerce."]);
  });

  it("commerce sans accès non signalé (annonce perdue) : relance sans SMS « ouvrez votre espace »", async () => {
    await order(ago(5), false);
    await escalateUnanswered(prisma, notifier, NOW);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toContain("pas d'accès à l'appli : appelez le +22890000000");
    expect(sms).toEqual([]);
  });
});

describe("liste de l'admin", () => {
  it("dit qui est joignable, dans la même lecture, sans renvoyer les secrets", async () => {
    const SECRET = "a".repeat(64);
    const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });
    await prisma.restaurant.create({ data: { id: "r2", slug: "boutique", name: "Boutique Afi", kind: "SHOP", phone: "+22890000001", address: "Bè", zoneId: "z1", openingHours: "[]", pinHash: "x", lastSeenAt: new Date() } });
    const list = (await request(app).get("/api/admin/restaurants").set("Authorization", `Bearer ${issueToken(SECRET)}`).expect(200)).body as Record<string, unknown>[];
    const byId = Object.fromEntries(list.map((r) => [r.id, r]));
    expect(byId.r1).toMatchObject({ hasAccess: false, reachable: false, notified: false });
    expect(byId.r2).toMatchObject({ hasAccess: true, reachable: true });
    for (const r of list) {
      expect(r).not.toHaveProperty("pinHash");
      expect(r).not.toHaveProperty("ownerPasswordHash");
      expect(r).not.toHaveProperty("staff");
    }
  });
});

describe("appel au restaurant qui ne répond pas", () => {
  it("à 3 min : l'appli du restaurant sonne comme un appel, ouverte sur la commande", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: "x", lastSeenAt: ago(6) } });
    const o = await order(ago(4));
    await escalateUnanswered(prisma, notifier, NOW);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({ role: "restaurant", subject: "r1" });
    expect(pushed[0].payload).toMatchObject({ call: "ring", alarm: true, tag: `late-call-${o.id}`, url: `/restaurant/commandes/${o.id}`, until: NOW.getTime() + 45_000 });
    expect(sent.at(-1)!.body).toContain("son appli sonne comme un appel");
  });

  it("à 6 min : 2e appel et numéro du gérant à l'équipe, une seule fois", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: "x", lastSeenAt: ago(9) } });
    await order(ago(7));
    await escalateUnanswered(prisma, notifier, NOW);
    expect(pushed.map((p) => p.payload.title)).toEqual(["Commande ZD-1 sans réponse", "Commande ZD-1 sans réponse"]);
    expect(pushed[1].payload.body).toContain("depuis 6 min");
    expect(sent.map((p) => p.title)).toEqual(["Commande ZD-1", "Sans réponse : ZD-1", "Toujours sans réponse : ZD-1"]);
    expect(sent.at(-1)!.body).toContain("Appelez le gérant au +22890000000");
    await escalateUnanswered(prisma, notifier, new Date(NOW.getTime() + MIN));
    expect(pushed).toHaveLength(2);
    expect(sent).toHaveLength(3);
  });

  it("sans accès : pas d'appel dans l'appli, l'équipe reçoit quand même le numéro à 6 min", async () => {
    await order(ago(7));
    await escalateUnanswered(prisma, notifier, NOW);
    expect(pushed).toEqual([]);
    expect(sent.at(-1)!.title).toBe("Toujours sans réponse : ZD-1");
    expect(sent.at(-1)!.body).toContain("+22890000000");
  });

  it("commande trop ancienne (plus de 15 min) : plus d'appel", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: "x", lastSeenAt: ago(30) } });
    await order(ago(16), false);
    await prisma.order.updateMany({ data: { alertedAdminAt: ago(13) } });
    await escalateUnanswered(prisma, notifier, NOW);
    expect(pushed).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("réponse du restaurant : la sonnerie s'arrête, seulement si la commande a pu sonner", () => {
    endLateCall(notifier, "r1", { id: "a", code: "ZD-9", alertedAdminAt: null }, true);
    expect(pushed).toEqual([]);
    endLateCall(notifier, "r1", { id: "a", code: "ZD-9", alertedAdminAt: NOW }, true);
    expect(pushed[0].payload).toMatchObject({ call: "end", tag: "late-call-a", title: "Commande ZD-9 acceptée" });
  });
});
