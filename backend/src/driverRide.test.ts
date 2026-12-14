import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { driverRideInput, parseStops, recordDriverRide } from "./driverRide.js";

// Course enregistrée par le livreur : client pris dans la rue, un ou plusieurs arrêts.

type Row = Record<string, unknown>;

function fakePrisma(opts: { driver?: Row | null; rides?: Row[]; customers?: Row[] } = {}) {
  const rides: Row[] = opts.rides ?? [];
  const customers: Row[] = opts.customers ?? [];
  const driver = opts.driver === undefined ? { name: "Kofi", status: "APPROVED", active: true, lastLatitude: 6.13, lastLongitude: 1.22 } : opts.driver;
  return {
    rides,
    customers,
    driver: { findUnique: async () => driver },
    customer: {
      findUnique: async ({ where }: { where: { phone: string } }) => customers.find((c) => c.phone === where.phone) ?? null,
      create: async ({ data }: { data: Row }) => {
        const c = { id: `c${customers.length + 1}`, deletedAt: null, ...data };
        customers.push(c);
        return c;
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(customers.find((c) => c.id === where.id)!, data),
    },
    zedRide: {
      findFirst: async ({ where }: { where: { driverId: string; status: { in: string[] } } }) =>
        rides.find((r) => r.driverId === where.driverId && where.status.in.includes(String(r.status))) ?? null,
      create: async ({ data }: { data: Row }) => {
        const r = { id: `r${rides.length + 1}`, ...data };
        rides.push(r);
        return r;
      },
    },
  };
}

const run = (prisma: ReturnType<typeof fakePrisma>, body: unknown) => recordDriverRide(prisma as unknown as PrismaClient, "d1", driverRideInput.parse(body), new Date("2026-12-14T19:00:00Z"));

describe("course enregistrée par le livreur", () => {
  it("plusieurs arrêts : gardés dans l'ordre, le dernier est la destination, client à bord", async () => {
    const prisma = fakePrisma();
    const { ride } = await run(prisma, { customerPhone: "90 12 34 56", customerName: "Ama", latitude: 6.14, longitude: 1.21, stops: ["Grand marché", "Pharmacie Bè", "Université"], price: 1500 });
    expect(ride.status).toBe("ONBOARD");
    const saved = prisma.rides[0];
    expect(parseStops(saved.stops as string)).toEqual(["Grand marché", "Pharmacie Bè", "Université"]);
    expect(saved).toMatchObject({ destination: "Université", source: "DRIVER", driverId: "d1", quotedPrice: 1500, latitude: 6.14 });
    expect(prisma.customers[0]).toMatchObject({ phone: "+22890123456", name: "Ama" });
  });

  it("course déjà faite : enregistrée terminée avec son prix ; sans GPS, dernière position du livreur", async () => {
    const prisma = fakePrisma();
    const { ride } = await run(prisma, { customerPhone: "90123456", stops: ["Adidogomé"], price: 700, done: true });
    expect(ride.status).toBe("COMPLETED");
    expect(prisma.rides[0]).toMatchObject({ price: 700, latitude: 6.13, longitude: 1.22 });
  });

  it("refuse une deuxième course en cours, un numéro invalide ou un compte non actif", async () => {
    await expect(run(fakePrisma({ rides: [{ driverId: "d1", status: "ONBOARD", code: "Z1" }] }), { customerPhone: "90123456", stops: ["Bè"] })).rejects.toThrow(/Z1/);
    await expect(run(fakePrisma(), { customerPhone: "123", stops: ["Bè"] })).rejects.toThrow(/invalide/);
    await expect(run(fakePrisma({ driver: { name: "K", status: "PENDING", active: true } }), { customerPhone: "90123456", stops: ["Bè"] })).rejects.toThrow(/non actif/);
  });

  it("au moins une destination, 8 arrêts au plus", () => {
    expect(driverRideInput.safeParse({ customerPhone: "90123456", stops: [] }).success).toBe(false);
    expect(driverRideInput.safeParse({ customerPhone: "90123456", stops: Array(9).fill("Bè") }).success).toBe(false);
  });
});
