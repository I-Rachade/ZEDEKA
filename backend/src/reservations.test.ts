import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { checkWhen, dayRange, ReservationError, reservationsRouter } from "./reservations.js";
import { restaurantRoleMay } from "./restaurantTeam.js";

// Réservations de table notées par l'équipe du restaurant.
type Row = { id: string; restaurantId: string; tableNumber: number | null; status: string; at: Date; customerName: string; [k: string]: unknown };

function setup() {
  const rows: Row[] = [];
  const match = (r: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (k === "at") {
        const c = v as { gt?: Date; lt?: Date; gte?: Date };
        return (!c.gt || r.at > c.gt) && (!c.lt || r.at < c.lt) && (!c.gte || r.at >= c.gte);
      }
      if (k === "id" && v && typeof v === "object") return r.id !== (v as { not: string }).not;
      return r[k] === v;
    });
  const prisma = {
    tableReservation: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => match(r, where)).sort((a, b) => +a.at - +b.at),
      count: async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => match(r, where)).length,
      findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => match(r, where)) ?? null,
      create: async ({ data }: { data: Row }) => {
        const r = { ...data, id: `res${rows.length + 1}`, status: "BOOKED" };
        rows.push(r);
        return r;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find((r) => r.id === where.id)!, data),
    },
  } as unknown as PrismaClient;
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.locals.restaurantId = "r1";
    next();
  });
  app.use("/reservations", reservationsRouter(prisma, (res) => res.locals.restaurantId, () => ({ role: "CASHIER", memberId: "u1", name: "Afi" })));
  return { app, rows };
}

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const booking = { customerName: "Kofi Mensah", customerPhone: "90 12 34 56", partySize: 4, tableNumber: 5 };

describe("réservations de table", () => {
  it("la caissière note et suit les réservations, pas d'autres réglages", () => {
    expect(restaurantRoleMay("CASHIER", "GET", "/reservations")).toBe(true);
    expect(restaurantRoleMay("CASHIER", "POST", "/reservations")).toBe(true);
    expect(restaurantRoleMay("CASHIER", "POST", "/reservations/abc/status")).toBe(true);
    expect(restaurantRoleMay("CASHIER", "POST", "/reservations/abc/autre")).toBe(false);
  });

  it("jour demandé, sinon aujourd'hui", () => {
    expect(dayRange("2026-12-24").key).toBe("2026-12-24");
    expect(dayRange("n'importe quoi", new Date("2026-12-11T10:00:00Z")).key).toBe("2026-12-11");
  });

  it("refuse une heure passée ou trop lointaine", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    expect(() => checkWhen(new Date("2026-12-11T09:00:00Z"), now)).toThrow(ReservationError);
    expect(() => checkWhen(new Date("2027-06-01T12:00:00Z"), now)).toThrow(ReservationError);
    expect(() => checkWhen(new Date("2026-12-11T11:30:00Z"), now)).not.toThrow();
  });

  it("crée, liste le jour et refuse la même table à moins de 2 heures", async () => {
    const { app, rows } = setup();
    const at = inHours(3);
    const res = await request(app).post("/reservations").send({ ...booking, at }).expect(201);
    expect(res.body).toMatchObject({ customerName: "Kofi Mensah", partySize: 4, tableNumber: 5, createdBy: "Afi", status: "BOOKED" });
    const clash = await request(app).post("/reservations").send({ ...booking, customerName: "Ama", at: inHours(4) }).expect(409);
    expect(clash.body.error).toMatch(/Table 5 déjà réservée/);
    await request(app).post("/reservations").send({ ...booking, customerName: "Ama", tableNumber: 6, at: inHours(4) }).expect(201);
    await request(app).post("/reservations").send({ ...booking, customerName: "Yao", tableNumber: null, at: inHours(3) }).expect(201);
    expect(rows).toHaveLength(3);
    const day = at.slice(0, 10);
    const list = await request(app).get(`/reservations?day=${day}`).expect(200);
    expect(list.body.day).toBe(day);
    expect(list.body.upcoming).toBe(3);
  });

  it("client arrivé, annulée : la table se libère", async () => {
    const { app } = setup();
    const at = inHours(3);
    const r = await request(app).post("/reservations").send({ ...booking, at }).expect(201);
    const seated = await request(app).post(`/reservations/${r.body.id}/status`).send({ status: "CANCELLED" }).expect(200);
    expect(seated.body).toMatchObject({ status: "CANCELLED", statusBy: "Afi" });
    await request(app).post("/reservations").send({ ...booking, customerName: "Ama", at }).expect(201);
    // Remettre l'ancienne en « réservée » : la table est prise entre-temps.
    await request(app).post(`/reservations/${r.body.id}/status`).send({ status: "BOOKED" }).expect(409);
    await request(app).post("/reservations/inconnue/status").send({ status: "SEATED" }).expect(404);
  });

  it("refuse un nom trop court ou un nombre de personnes nul", async () => {
    const { app } = setup();
    await request(app).post("/reservations").send({ ...booking, customerName: "K", at: inHours(3) }).expect(400);
    await request(app).post("/reservations").send({ ...booking, partySize: 0, at: inHours(3) }).expect(400);
  });
});
