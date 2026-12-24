import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { realDb } from "./testing/realDb.js";

// État de l'appli livreur (GET /api/livreur/current), sur une vraie base : les lectures sont lancées en parallèle,
// et une proposition hors délai n'est jamais montrée, même si son retrait (expireAssignments) tourne en même temps.
const SECRET = "s".repeat(64);
let prisma: PrismaClient;

beforeEach(async () => {
  prisma = await realDb();
  await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
  await prisma.driver.create({ data: { id: "d1", name: "Kofi", phone: "+22890000001" } });
  for (const id of ["o1", "o2"]) {
    await prisma.order.create({
      data: { id, code: `ZD-${id}`, zoneId: "z1", driverId: "d1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 500, total: 2500 },
    });
  }
});

const current = () => {
  const app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });
  return request(app).get("/api/livreur/current").set("Authorization", `Bearer ${issueToken(SECRET, Date.now(), "driver", "d1")}`);
};

describe("GET /api/livreur/current", () => {
  it("montre la proposition encore valable et retire celle restée sans réponse", async () => {
    await prisma.driverAssignment.create({ data: { id: "a-fresh", orderId: "o1", driverId: "d1" } });
    await prisma.driverAssignment.create({ data: { id: "a-old", orderId: "o2", driverId: "d1", createdAt: new Date(Date.now() - 10 * 60_000) } });
    const res = await current();
    expect(res.status).toBe(200);
    expect(res.body.offers.map((o: { id: string }) => o.id)).toEqual(["a-fresh"]);
    expect(new Date(res.body.offers[0].expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect((await prisma.driverAssignment.findUniqueOrThrow({ where: { id: "a-old" } })).status).toBe("EXPIRED");
    // La course non acceptée revient à la répartition.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: "o2" } })).driverId).toBeNull();
  });

  it("donne les invitations de restaurants et les missions (aucune sans service)", async () => {
    const res = await current();
    expect(res.status).toBe(200);
    expect(res.body.favoriteInvites).toBe(0);
    expect(res.body.missions).toBeNull();
    expect(res.body.offers).toEqual([]);
    expect(res.body.active).toEqual([]);
  });

  it("compte les missions de service quand le livreur en fait (fiche lue avant les missions)", async () => {
    await prisma.driver.update({ where: { id: "d1" }, data: { serviceCodes: "GAS,LAUNDRY" } });
    await prisma.driver.create({ data: { id: "d2", name: "Afi", phone: "+22890000002" } });
    await prisma.customer.create({ data: { id: "c1", phone: "+22890112233" } });
    const mission = (id: string, module: string, status: string, providerId: string | null = null) =>
      prisma.serviceRequest.create({ data: { id, code: `SV-${id}`, module, status, customerId: "c1", address: "Bè", summary: "Mission", estimate: 1000, providerId } });
    await mission("s1", "GAS", "PENDING");
    await mission("s2", "LAUNDRY", "PENDING");
    await mission("s3", "CLEANING", "PENDING"); // service que le livreur ne fait pas
    await mission("s4", "GAS", "ACCEPTED", "d1");
    await mission("s5", "GAS", "ACCEPTED", "d2"); // chez un autre prestataire
    await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000003", address: "Bè" } });
    await prisma.favoriteDriver.create({ data: { driverId: "d1", restaurantId: "r1", status: "INVITED" } });
    const res = await current();
    expect(res.status).toBe(200);
    expect(res.body.missions).toEqual({ codes: ["GAS", "LAUNDRY"], available: 2, active: 1 });
    expect(res.body.favoriteInvites).toBe(1);
  });
});
