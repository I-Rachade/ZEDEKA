import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { CUSTOMER_TOKEN_TTL_MS, issueToken } from "./auth.js";
import { silentNotifier } from "./notify.js";
import { assignDriver, driverAppRouter, forcedAssignment } from "./routes/driverApp.js";
import { realDb } from "./testing/realDb.js";

// Bandeau « Course attribuée par le dispatch » : le serveur dit lui-même quelle course est attribuée d'office (forced),
// le téléphone ne devine plus.
const SECRET = "test-secret-livreur";
const MIN = 60_000;
let prisma: PrismaClient;
let app: express.Express;
const token = (id: string) => `Bearer ${issueToken(SECRET, Date.now(), "driver", id, CUSTOMER_TOKEN_TTL_MS)}`;

async function order(id: string, driverId: string, pickupAt: Date | null = null, status: "CONFIRMED" | "PICKED_UP" = "CONFIRMED") {
  return prisma.order.create({
    data: { id, code: `ZD-${id}`, type: "PARCEL", status, zoneId: "z1", driverId, customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 500, total: 2500, pickupAt },
  });
}
const current = async (driverId: string) => (await request(app).get("/api/livreur/current").set("Authorization", token(driverId)).expect(200)).body;

beforeEach(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.driver.create({ data: { id: "staff", name: "Koffi", phone: "+22890000011", employment: "STAFF" } });
  await prisma.driver.create({ data: { id: "free", name: "Yao", phone: "+22890000022" } });
  app = express();
  app.use(express.json());
  app.use("/api/livreur", driverAppRouter(prisma, { secret: SECRET, notifier: silentNotifier, devCodes: true, dispatchPhone: "+22890000000" }));
});

describe("forcedAssignment", () => {
  const at = new Date("2026-12-24T12:00:00Z");
  it("vrai seulement pour une affectation créée déjà acceptée, hors réservation", () => {
    expect(forcedAssignment({ createdAt: at, respondedAt: at }, null)).toBe(true);
    // Acceptée par le livreur : réponse après la proposition.
    expect(forcedAssignment({ createdAt: at, respondedAt: new Date(at.getTime() + 4000) }, null)).toBe(false);
    expect(forcedAssignment({ createdAt: at, respondedAt: null }, null)).toBe(false);
    expect(forcedAssignment(undefined, null)).toBe(false);
    // Réservation d'un retrait programmé (plus de 30 min avant l'heure) : pas de bandeau quand elle passe en cours.
    expect(forcedAssignment({ createdAt: at, respondedAt: at }, new Date(at.getTime() + 2 * 60 * MIN))).toBe(false);
    // Retrait dans moins de 30 min : course attribuée d'office comme une autre.
    expect(forcedAssignment({ createdAt: at, respondedAt: at }, new Date(at.getTime() + 20 * MIN))).toBe(true);
  });
});

describe("GET /livreur/current : champ forced des courses en cours", () => {
  it("salarié : la course attribuée d'office est signalée", async () => {
    await order("o1", "staff");
    await assignDriver(prisma, silentNotifier, { id: "o1", code: "ZD-o1", driverId: null }, "staff", "Répartition");
    const a = await prisma.driverAssignment.findFirstOrThrow({ where: { orderId: "o1" } });
    expect(a.respondedAt?.getTime()).toBe(a.createdAt.getTime());
    const body = await current("staff");
    expect(body.active).toHaveLength(1);
    expect(body.active[0]).toMatchObject({ id: "o1", forced: true });
    // Détail interne de la requête : pas renvoyé au téléphone.
    expect(body.active[0].assignments).toBeUndefined();
  });

  it("indépendant : la course qu'il vient d'accepter n'est pas annoncée comme attribuée d'office", async () => {
    await order("o2", "free");
    await assignDriver(prisma, silentNotifier, { id: "o2", code: "ZD-o2", driverId: null }, "free", "Répartition");
    const offered = await current("free");
    expect(offered.offers).toHaveLength(1);
    expect(offered.active).toHaveLength(0);
    await request(app).post(`/api/livreur/assignments/${offered.offers[0].id}/accept`).set("Authorization", token("free")).expect(200);
    const body = await current("free");
    expect(body.active[0]).toMatchObject({ id: "o2", forced: false });
  });

  it("salarié : un retrait réservé à l'avance qui passe en cours n'est pas annoncé", async () => {
    const now = Date.now();
    // Réservé il y a 2 h pour un retrait dans 10 min : la course est maintenant « en cours ».
    await order("o3", "staff", new Date(now + 10 * MIN));
    await assignDriver(prisma, silentNotifier, { id: "o3", code: "ZD-o3", driverId: null }, "staff", "Répartition", new Date(now - 2 * 60 * MIN));
    const body = await current("staff");
    expect(body.active[0]).toMatchObject({ id: "o3", forced: false });
  });
});

describe("étape rejouée depuis la file hors ligne", () => {
  it("une livraison avec espèces renvoyée deux fois n'encaisse qu'une fois", async () => {
    await order("o4", "staff", null, "PICKED_UP");
    await assignDriver(prisma, silentNotifier, { id: "o4", code: "ZD-o4", driverId: null }, "staff", "Répartition");
    const step = { status: "DELIVERED", at: new Date().toISOString(), cashCollected: 2500 };
    const first = await request(app).post("/api/livreur/orders/o4/status").set("Authorization", token("staff")).send(step).expect(200);
    const before = await prisma.order.findUniqueOrThrow({ where: { id: "o4" } });
    expect(before.status).toBe("DELIVERED");
    expect(before.cashCollected).toBe(2500);
    // Même étape rejouée (réponse perdue, file renvoyée après reconnexion) : rien ne change.
    const again = await request(app).post("/api/livreur/orders/o4/status").set("Authorization", token("staff")).send({ ...step, cashCollected: 3000 }).expect(200);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: "o4" } });
    expect(after).toEqual(before);
    expect(again.body.status).toBe(first.body.status);
  });
});
