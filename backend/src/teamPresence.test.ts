import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { staffMay } from "./team.js";
import { blockedDriverIds, driverStatus, staffStatus, type DriverFacts } from "./teamPresence.js";
import { realDb } from "./testing/realDb.js";

// Appli d'équipe, étape 1 : statut automatique et statut à la main, tableau « Qui fait quoi » et ses droits.
const SECRET = "s".repeat(64);
const now = new Date("2026-12-31T10:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const pickup = { latitude: 6.1319, longitude: 1.2228 };
const base: DriverFacts = { online: true, activeOrder: null, position: null, openIssue: null, manual: null, lastCourseEventAt: null };

describe("statut d'un livreur", () => {
  it("hors ligne passe avant tout", () => {
    expect(driverStatus({ ...base, online: false, manual: { status: "PAUSE", note: null, until: null, updatedAt: ago(1) } }, now).status).toBe("OFFLINE");
  });

  it("un problème ouvert passe avant la course", () => {
    const s = driverStatus({ ...base, activeOrder: { status: "PICKED_UP", pickup }, openIssue: { kind: "CUSTOMER_UNREACHABLE", createdAt: ago(3) } }, now);
    expect(s.status).toBe("PROBLEM");
    expect(s.note).toBe("CUSTOMER_UNREACHABLE");
  });

  it("suit la course : vers le ramassage, au point de retrait (100 m, position fraîche), en livraison", () => {
    const order = { status: "CONFIRMED", pickup };
    expect(driverStatus({ ...base, activeOrder: order }, now).status).toBe("TO_PICKUP");
    const near = { latitude: 6.1322, longitude: 1.2229, at: ago(1) };
    expect(driverStatus({ ...base, activeOrder: order, position: near }, now).status).toBe("AT_PICKUP");
    expect(driverStatus({ ...base, activeOrder: order, position: { ...near, at: ago(10) } }, now).status).toBe("TO_PICKUP");
    expect(driverStatus({ ...base, activeOrder: { status: "PICKED_UP", pickup } }, now).status).toBe("DELIVERING");
  });

  it("garde « Bouchon » pendant la course, et la pause hors course jusqu'à sa fin", () => {
    const traffic = { status: "TRAFFIC", note: null, until: null, updatedAt: ago(2) };
    expect(driverStatus({ ...base, activeOrder: { status: "PICKED_UP", pickup }, manual: traffic }, now).status).toBe("TRAFFIC");
    expect(driverStatus({ ...base, manual: traffic }, now).status).toBe("AVAILABLE");
    const pause = { status: "PAUSE", note: null, until: new Date(now.getTime() + 10 * 60_000), updatedAt: ago(5) };
    const s = driverStatus({ ...base, manual: pause }, now);
    expect([s.status, s.source, s.label]).toEqual(["PAUSE", "MANUAL", "En pause"]);
    expect(driverStatus({ ...base, manual: { ...pause, until: ago(1) } }, now).status).toBe("AVAILABLE");
  });

  it("une course plus récente remplace le statut à la main", () => {
    const pause = { status: "PAUSE", note: null, until: null, updatedAt: ago(10) };
    expect(driverStatus({ ...base, manual: pause, lastCourseEventAt: ago(2) }, now).status).toBe("AVAILABLE");
    expect(driverStatus({ ...base, manual: pause, lastCourseEventAt: ago(20) }, now).status).toBe("PAUSE");
  });

  it("le bureau sans statut choisi n'a pas de statut", () => {
    expect(staffStatus(null, now)).toBeNull();
    expect(staffStatus({ status: "MEETING", note: null, until: null, updatedAt: ago(1) }, now)?.label).toBe("En réunion");
  });
});

describe("droits des nouveaux rôles", () => {
  it("tout le monde ouvre l'équipe ; chaque rôle garde son périmètre", () => {
    for (const role of ["SECRETARY", "FIELD", "VIDEO", "HR", "ACCOUNTANT", "DISPATCHER", "MANAGER", "DEPUTY"] as const) {
      expect(staffMay(role, "GET", "/equipe")).toBe(true);
      expect(staffMay(role, "POST", "/equipe/status")).toBe(true);
    }
    expect(staffMay("SECRETARY", "GET", "/requests")).toBe(true);
    expect(staffMay("SECRETARY", "GET", "/orders")).toBe(true);
    expect(staffMay("SECRETARY", "PATCH", "/orders/o1")).toBe(false);
    expect(staffMay("SECRETARY", "GET", "/finance")).toBe(false);
    expect(staffMay("FIELD", "POST", "/crm/notes")).toBe(true);
    expect(staffMay("FIELD", "GET", "/orders")).toBe(false);
    expect(staffMay("VIDEO", "GET", "/crm")).toBe(false);
    expect(staffMay("VIDEO", "GET", "/team")).toBe(false);
  });
});

describe("tableau de l'équipe (API)", () => {
  let prisma: PrismaClient;
  const app = () => createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });
  const asDriver = (id: string) => `Bearer ${issueToken(SECRET, Date.now(), "driver", id)}`;
  const asStaff = (id: string) => `Bearer ${issueToken(SECRET, Date.now(), "admin", id)}`;

  beforeEach(async () => {
    prisma = await realDb();
    await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await prisma.restaurant.create({ data: { id: "r1", name: "Maquis du Port", slug: "maquis-du-port", phone: "+22890000099", address: "Port", zoneId: "z1", latitude: pickup.latitude, longitude: pickup.longitude } });
    await prisma.driver.create({ data: { id: "d1", name: "Kofi", phone: "+22890000001", employment: "STAFF", status: "APPROVED", online: true } });
    await prisma.driver.create({ data: { id: "d2", name: "Afi", phone: "+22890000002", employment: "FREELANCE", status: "APPROVED", online: true } });
    await prisma.driver.create({ data: { id: "d3", name: "Yao", phone: "+22890000003", employment: "STAFF", status: "APPROVED", online: false } });
    const hash = bcrypt.hashSync("mot-de-passe-2026", 4);
    await prisma.teamMember.create({ data: { id: "m1", name: "Emefa", email: "emefa@zedeka.tg", passwordHash: hash, role: "DISPATCHER" } });
    await prisma.teamMember.create({ data: { id: "m2", name: "Taou", email: "taou@zedeka.tg", passwordHash: hash, role: "VIDEO" } });
    await prisma.order.create({
      data: { id: "o1", code: "ZD-0001", zoneId: "z1", restaurantId: "r1", driverId: "d1", status: "PICKED_UP", pickedUpAt: new Date(), customerName: "Ama", customerPhone: "+22890112233", address: "Rue 12, Bè", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 500, total: 2500 },
    });
  });

  it("le livreur salarié voit l'équipe, sans numéro ni adresse de client", async () => {
    const res = await request(app()).get("/api/livreur/equipe").set("Authorization", asDriver("d1"));
    expect(res.status).toBe(200);
    const kofi = res.body.members.find((m: { subject: string }) => m.subject === "driver:d1");
    expect(kofi.status.status).toBe("DELIVERING");
    expect(kofi.order).toMatchObject({ code: "ZD-0001", from: "Maquis du Port", to: "Bè", step: "DELIVERING" });
    expect(res.body.members.map((m: { name: string }) => m.name)).toEqual(expect.arrayContaining(["Emefa", "Taou", "Afi", "Yao"]));
    expect(res.body.counts).toMatchObject({ onDuty: 2, onCourse: 1, available: 1 });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("+22890112233");
    expect(text).not.toContain("Rue 12");
    expect(text).not.toContain("+22890000002");
  });

  it("le livreur indépendant choisit son statut mais ne voit pas l'équipe", async () => {
    expect((await request(app()).get("/api/livreur/equipe").set("Authorization", asDriver("d2"))).status).toBe(403);
    expect((await request(app()).get("/api/livreur/equipe/history/driver:d1").set("Authorization", asDriver("d2"))).status).toBe(403);
    const set = await request(app()).post("/api/livreur/equipe/status").set("Authorization", asDriver("d2")).send({ status: "PAUSE", minutes: 15 });
    expect(set.status).toBe(200);
    const mine = await request(app()).get("/api/livreur/equipe/status").set("Authorization", asDriver("d2"));
    expect(mine.body.status.status).toBe("PAUSE");
  });

  it("refuse une pause de plus d'une heure, et « Bouchon » sans course", async () => {
    const long = await request(app()).post("/api/livreur/equipe/status").set("Authorization", asDriver("d2")).send({ status: "PAUSE", minutes: 90 });
    expect(long.status).toBe(400);
    const traffic = await request(app()).post("/api/livreur/equipe/status").set("Authorization", asDriver("d2")).send({ status: "TRAFFIC" });
    expect(traffic.status).toBe(400);
    expect((await request(app()).post("/api/livreur/equipe/status").set("Authorization", asDriver("d1")).send({ status: "TRAFFIC" })).status).toBe(200);
  });

  it("fin de service : le livreur passe hors ligne", async () => {
    await request(app()).post("/api/livreur/equipe/status").set("Authorization", asDriver("d2")).send({ status: "END_OF_SHIFT" });
    expect((await prisma.driver.findUniqueOrThrow({ where: { id: "d2" } })).online).toBe(false);
  });

  it("le dispatch corrige un statut avec son nom ; le vidéaste ne peut pas", async () => {
    const no = await request(app()).post("/api/admin/equipe/drivers/d2/status").set("Authorization", asStaff("m2")).send({ status: "BREAKDOWN" });
    expect(no.status).toBe(403);
    const ok = await request(app()).post("/api/admin/equipe/drivers/d2/status").set("Authorization", asStaff("m1")).send({ status: "BREAKDOWN", note: "pneu" });
    expect(ok.status).toBe(200);
    const history = await request(app()).get("/api/admin/equipe/history/driver:d2").set("Authorization", asStaff("m2"));
    expect(history.status).toBe(200);
    expect(history.body.events[0]).toMatchObject({ kind: "DISPATCH", byName: "Emefa", label: "Panne · pneu" });
    expect(await blockedDriverIds(prisma)).toEqual(new Set(["d2"]));
  });

  it("chaque membre du bureau choisit son statut", async () => {
    const set = await request(app()).post("/api/admin/equipe/status").set("Authorization", asStaff("m2")).send({ status: "SHOOTING", minutes: 120 });
    expect(set.status).toBe(200);
    const board = await request(app()).get("/api/admin/equipe").set("Authorization", asStaff("m2"));
    expect(board.status).toBe(200);
    expect(board.body.me.status.label).toBe("En tournage");
    expect(board.body.me.canCorrect).toBe(false);
    expect(board.body.me.options.manual.find((o: { key: string }) => o.key === "SHOOTING").suggested).toBe(true);
    const taou = board.body.members.find((m: { subject: string }) => m.subject === "staff:m2");
    expect(taou).toMatchObject({ job: "Vidéaste", kind: "STAFF" });
    // Le vidéaste ne va pas ailleurs dans l'admin.
    expect((await request(app()).get("/api/admin/orders").set("Authorization", asStaff("m2"))).status).toBe(403);
  });

  it("une pause ne bloque plus les offres après une course plus récente", async () => {
    await request(app()).post("/api/livreur/equipe/status").set("Authorization", asDriver("d2")).send({ status: "CHARGING" });
    expect(await blockedDriverIds(prisma)).toEqual(new Set(["d2"]));
    await prisma.order.create({ data: { id: "o2", code: "ZD-0002", zoneId: "z1", customerName: "Ama", customerPhone: "+22890112233", address: "Bè", paymentMethod: "CASH", subtotal: 1000, deliveryFee: 500, total: 1500 } });
    await prisma.driverAssignment.create({ data: { orderId: "o2", driverId: "d2", createdAt: new Date(Date.now() + 1000) } });
    expect(await blockedDriverIds(prisma, new Date(Date.now() + 2000))).toEqual(new Set());
  });
});
