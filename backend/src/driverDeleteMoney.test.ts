import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { deleteDriverAccount } from "./accountDeletion.js";

// Audit du 15 décembre 2026 : un livreur qui doit de l'argent à Zedeka (leasing, crédit, sac) n'est pas supprimé ;
// celui qui a seulement un historique d'argent est fermé, pas effacé.
type Row = Record<string, unknown>;
function setup(tables: Partial<Record<"leaseContract" | "leasePayment" | "riderFinance" | "driverBag" | "driverSubscription" | "driverChallengeReward", Row[]>>) {
  const driver: Row = { id: "d1", name: "Kodjo", deletedAt: null };
  const calls = { deleted: 0, updated: [] as Row[] };
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([k, v]) => (v && typeof v === "object" && "in" in v ? (v as { in: unknown[] }).in.includes(row[k]) : row[k] === v));
  const table = (rows: Row[] = []) => ({ count: async ({ where }: { where: Row }) => rows.filter((r) => matches(r, where)).length });
  const zero = { count: async () => 0, deleteMany: async () => ({ count: 0 }), findMany: async () => [] };
  const prisma = {
    driver: {
      findUnique: async () => driver,
      delete: async () => {
        calls.deleted++;
        return driver;
      },
      update: async ({ data }: { data: Row }) => {
        calls.updated.push(data);
        return driver;
      },
    },
    order: zero,
    zedRide: zero,
    serviceRequest: zero,
    driverAssignment: zero,
    cashCollection: zero,
    driverIssue: zero,
    zedPayment: zero,
    zedDocument: zero,
    zedOffer: zero,
    driverLocation: zero,
    pushSubscription: zero,
    leaseContract: table(tables.leaseContract),
    leasePayment: table(tables.leasePayment),
    riderFinance: table(tables.riderFinance),
    driverBag: table(tables.driverBag),
    driverSubscription: table(tables.driverSubscription),
    driverChallengeReward: table(tables.driverChallengeReward),
  } as unknown as PrismaClient;
  return { prisma, calls };
}

describe("suppression d'un livreur et argent dû", () => {
  it("refusée avec un leasing en cours, un crédit pas soldé ou un sac pas rendu", async () => {
    const lease = setup({ leaseContract: [{ driverId: "d1", status: "ACTIVE" }] });
    expect(await deleteDriverAccount(lease.prisma, undefined, "d1", "admin")).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/leasing/) });
    const loan = setup({ riderFinance: [{ driverId: "d1", kind: "LOAN", status: "ACTIVE" }] });
    expect(await deleteDriverAccount(loan.prisma, undefined, "d1", "self")).toMatchObject({ ok: false, error: expect.stringMatching(/crédit/) });
    const bag = setup({ driverBag: [{ driverId: "d1", returnedAt: null }] });
    expect(await deleteDriverAccount(bag.prisma, undefined, "d1", "admin")).toMatchObject({ ok: false, error: expect.stringMatching(/sac/) });
    expect(lease.calls.deleted + loan.calls.deleted + bag.calls.deleted).toBe(0);
  });

  it("historique d'argent soldé : compte fermé, pas effacé", async () => {
    const { prisma, calls } = setup({
      leaseContract: [{ driverId: "d1", status: "ENDED" }],
      riderFinance: [{ driverId: "d1", kind: "LOAN", status: "CLOSED" }],
      driverBag: [{ driverId: "d1", returnedAt: new Date() }],
    });
    expect(await deleteDriverAccount(prisma, undefined, "d1", "admin")).toEqual({ ok: true, kept: true });
    expect(calls.deleted).toBe(0);
    expect(calls.updated[0]).toMatchObject({ active: false });
  });

  it("une prime de défi ou un abonnement payé suffit à garder la ligne", async () => {
    const { prisma, calls } = setup({ driverChallengeReward: [{ driverId: "d1" }] });
    expect(await deleteDriverAccount(prisma, undefined, "d1", "admin")).toEqual({ ok: true, kept: true });
    expect(calls.deleted).toBe(0);
  });

  it("sans rien : effacé", async () => {
    const { prisma, calls } = setup({});
    expect(await deleteDriverAccount(prisma, undefined, "d1", "admin")).toEqual({ ok: true, kept: false });
    expect(calls.deleted).toBe(1);
  });
});
