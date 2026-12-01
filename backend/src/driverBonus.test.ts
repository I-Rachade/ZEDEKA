import type { Order, PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { deliveryBonus, inRush, instantBonus, parseRushHours, type BonusSettings } from "./driverBonus.js";
import { statusUpdate } from "./orderFlow.js";

const base: BonusSettings = { rainBonus: 200, rushBonus: 150, streakBonus: 300, streakLength: 10, raining: false, rushHours: "11:30-13:30, 18:00-20:30" };
const at = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00Z`); // Lomé = UTC

function streakPrisma(start = 0) {
  const d = { id: "d1", deliveryStreak: start };
  return {
    d,
    prisma: {
      driver: {
        update: async ({ data }: { data: { deliveryStreak: { increment: number } } }) => ((d.deliveryStreak += data.deliveryStreak.increment), { deliveryStreak: d.deliveryStreak }),
        updateMany: async ({ where, data }: { where: { deliveryStreak: number }; data: { deliveryStreak: number } }) => {
          if (d.deliveryStreak !== where.deliveryStreak) return { count: 0 };
          d.deliveryStreak = data.deliveryStreak;
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient,
  };
}

describe("primes des livreurs", () => {
  it("lit les heures de rush et refuse un texte mal écrit", () => {
    expect(parseRushHours("")).toEqual([]);
    expect(parseRushHours("11:30-13:30,18:00-20:30")).toEqual([[690, 810], [1080, 1230]]);
    expect(parseRushHours("midi")).toBeNull();
    expect(parseRushHours("14:00-12:00")).toBeNull();
  });

  it("rush à l'heure de Lomé (UTC), fin de plage exclue", () => {
    expect(inRush(base.rushHours, at("12:00"))).toBe(true);
    expect(inRush(base.rushHours, at("13:30"))).toBe(false);
    expect(inRush(base.rushHours, at("19:15"))).toBe(true);
    expect(inRush("", at("12:00"))).toBe(false);
  });

  it("pluie et rush s'additionnent", () => {
    expect(instantBonus({ ...base, raining: true }, at("12:00"))).toEqual({ amount: 350, kinds: ["RAIN", "RUSH"] });
    expect(instantBonus(base, at("15:00"))).toEqual({ amount: 0, kinds: [] });
  });

  it("prime série à la 10e course d'affilée, puis la série repart de zéro", async () => {
    const { prisma, d } = streakPrisma(8);
    expect((await deliveryBonus(prisma, "d1", base, at("15:00"))).amount).toBe(0);
    expect(d.deliveryStreak).toBe(9);
    expect(await deliveryBonus(prisma, "d1", base, at("15:00"))).toEqual({ amount: 300, kinds: ["STREAK"] });
    expect(d.deliveryStreak).toBe(0);
  });

  it("la prime est ajoutée à la part de l'indépendant, jamais à celle d'un salarié", async () => {
    const order = { id: "o1", type: "PARCEL", status: "PICKED_UP", deliveryFee: 1000, extraFee: 0, driverId: "d1", paymentMethod: "CASH", fulfillment: "DELIVERY", restaurantId: null } as unknown as Order;
    const prismaFor = (employment: string) =>
      ({
        settings: { findFirst: async () => ({ ...base, raining: true, rushHours: "", foodDriverCommission: 0, parcelDriverCommission: 80 }) },
        driver: { ...streakPrisma(0).prisma.driver, findUnique: async () => ({ employment }) },
      }) as unknown as PrismaClient;
    const free = await statusUpdate(prismaFor("FREELANCE"), order, "DELIVERED");
    expect(free.driverBonus).toBe(200);
    expect(free.driverBonusKinds).toBe("RAIN");
    expect(free.driverEarning).toBe(800 + 200);
    const staff = await statusUpdate(prismaFor("STAFF"), order, "DELIVERED");
    expect(staff.driverEarning).toBe(0);
    expect(staff.driverBonus).toBeUndefined();
  });
});
