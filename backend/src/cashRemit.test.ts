import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { remindCashRemit, remitDeadline } from "./cashRemit.js";
import type { Notifier } from "./notify.js";

const cashOrder = (driverId: string, total: number) => ({ driverId, total, cashCollected: null, paymentMethod: "CASH", paidByDriver: false, subtotal: 0, commission: 0, discount: 0, promoPayer: null });

function setup(hour: number, orders: ReturnType<typeof cashOrder>[]) {
  const reminded: Record<string, string | null> = {};
  const sent: { to: string; title: string; body: string }[] = [];
  const prisma = {
    settings: { findFirst: async () => ({ cashRemitHour: hour }) },
    order: { findMany: async () => orders },
    driver: {
      updateMany: async ({ where, data }: { where: { id: string }; data: { cashRemindedOn: string } }) => {
        if (reminded[where.id] === data.cashRemindedOn) return { count: 0 };
        reminded[where.id] = data.cashRemindedOn;
        return { count: 1 };
      },
      findUnique: async () => ({ name: "Kofi" }),
    },
  } as unknown as PrismaClient;
  const notifier = {
    push: async (_k: string, to: string, p: { title: string; body: string }) => void sent.push({ to, ...p }),
    staff: async (_c: string, p: { title: string; body: string }) => void sent.push({ to: "staff", ...p }),
  } as unknown as Notifier;
  return { prisma, notifier, sent };
}

describe("heure limite de remise des espèces", () => {
  it("pas d'heure réglée : rien", () => {
    expect(remitDeadline(0, new Date("2026-12-04T20:00:00Z"))).toBeNull();
    expect(remitDeadline(19, new Date("2026-12-04T20:00:00Z"))?.toISOString()).toBe("2026-12-04T19:00:00.000Z");
  });

  it("avant l'heure : aucun rappel ; après : livreur et équipe prévenus une fois", async () => {
    const { prisma, notifier, sent } = setup(19, [cashOrder("d1", 3000), cashOrder("d1", 2000)]);
    expect(await remindCashRemit(prisma, notifier, new Date("2026-12-04T18:30:00Z"))).toBe(0);
    expect(await remindCashRemit(prisma, notifier, new Date("2026-12-04T19:20:00Z"))).toBe(1);
    expect(sent.map((s) => s.to)).toEqual(["d1", "staff"]);
    expect(sent[0].body).toContain("5");
    expect(await remindCashRemit(prisma, notifier, new Date("2026-12-04T20:20:00Z"))).toBe(0);
    expect(await remindCashRemit(prisma, notifier, new Date("2026-12-05T19:20:00Z"))).toBe(1);
  });

  it("rien à remettre : pas de rappel", async () => {
    const { prisma, notifier } = setup(19, []);
    expect(await remindCashRemit(prisma, notifier, new Date("2026-12-04T19:20:00Z"))).toBe(0);
  });
});
