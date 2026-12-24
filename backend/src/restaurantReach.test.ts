import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { silentNotifier, type Notifier, type PushPayload } from "./notify.js";
import { restaurantReach, staffNewOrder } from "./restaurantReach.js";
import { realDb } from "./testing/realDb.js";

let prisma: PrismaClient;
let sent: PushPayload[];
let notifier: Notifier;
const normal: PushPayload = { title: "Commande ZD-1", body: "Chez Ama · 2 500 F", url: "/admin/commandes/o1", tag: "order-o1" };
const announce = async () => {
  await staffNewOrder(prisma, notifier, "r1", { code: "ZD-1" }, normal);
  return sent.at(-1)!;
};
const reach = async () => (await restaurantReach(prisma)).get("r1");

beforeEach(async () => {
  prisma = await realDb();
  sent = [];
  notifier = { ...silentNotifier, staff: async (_c, p) => (sent.push(p), 1) };
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000000", address: "Bè", zoneId: "z1", openingHours: "[]" } });
});

describe("restaurant qui ne voit pas ses commandes", () => {
  it("sans accès : l'équipe reçoit une alarme avec le numéro à appeler", async () => {
    expect(await reach()).toEqual({ hasAccess: false, notified: false });
    const p = await announce();
    expect(p).toMatchObject({ title: "Restaurant à appeler : ZD-1", alarm: true, url: normal.url, tag: normal.tag });
    expect(p.body).toContain("+22890000000");
    expect(p.body).toContain("2 500 F");
  });

  it("avec un PIN, un mot de passe ou un membre actif : annonce normale, sans alarme", async () => {
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: "x" } });
    expect(await announce()).toEqual(normal);
    await prisma.restaurant.update({ where: { id: "r1" }, data: { pinHash: null, ownerEmail: "a@a.tg", ownerPasswordHash: "x" } });
    expect(await announce()).toEqual(normal);
    await prisma.restaurant.update({ where: { id: "r1" }, data: { ownerPasswordHash: null } });
    const m = await prisma.restaurantStaff.create({ data: { restaurantId: "r1", name: "Afi", email: "b@a.tg", passwordHash: "x" } });
    expect(await announce()).toEqual(normal);
    await prisma.restaurantStaff.update({ where: { id: m.id }, data: { active: false } });
    expect((await announce()).alarm).toBe(true);
  });

  it("dit si un appareil reçoit les notifications", async () => {
    await prisma.pushSubscription.create({ data: { role: "restaurant", subject: "r1", endpoint: "https://fcm.googleapis.com/x", p256dh: "k", auth: "a" } });
    expect((await reach())?.notified).toBe(true);
  });

  it("base indisponible : l'annonce normale part quand même", async () => {
    await staffNewOrder({ restaurant: { findUnique: async () => { throw new Error("D1"); } } } as unknown as PrismaClient, notifier, "r1", { code: "ZD-1" }, normal);
    expect(sent).toEqual([normal]);
  });
});
