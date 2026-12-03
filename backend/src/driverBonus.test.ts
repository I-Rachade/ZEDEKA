import type { Order, PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { deliveryBonus, type BonusSettings } from "./driverBonus.js";
import { statusUpdate } from "./orderFlow.js";

const base: BonusSettings = { rainBonus: 200, streakBonus: 300, streakLength: 10, raining: false };

function streakPrisma(start = 0) {
  const d = { id: "d1", deliveryStreak: start };
  return {
    d,
    driver: {
      update: async ({ data }: { data: { deliveryStreak: { increment: number } } }) => ((d.deliveryStreak += data.deliveryStreak.increment), { deliveryStreak: d.deliveryStreak }),
      updateMany: async ({ where, data }: { where: { deliveryStreak: number }; data: { deliveryStreak: number } }) => {
        if (d.deliveryStreak !== where.deliveryStreak) return { count: 0 };
        d.deliveryStreak = data.deliveryStreak;
        return { count: 1 };
      },
    },
  };
}

describe("primes des livreurs", () => {
  it("prime pluie seulement pendant « Il pleut »", async () => {
    const { driver } = streakPrisma(0);
    const prisma = { driver } as unknown as PrismaClient;
    expect(await deliveryBonus(prisma, "d1", { ...base, raining: true })).toEqual({ amount: 200, kinds: ["RAIN"] });
    expect(await deliveryBonus(prisma, "d1", base)).toEqual({ amount: 0, kinds: [] });
  });

  it("prime série à la 10e course d'affilée, puis la série repart de zéro", async () => {
    const { driver, d } = streakPrisma(8);
    const prisma = { driver } as unknown as PrismaClient;
    expect((await deliveryBonus(prisma, "d1", base)).amount).toBe(0);
    expect(d.deliveryStreak).toBe(9);
    expect(await deliveryBonus(prisma, "d1", { ...base, raining: true })).toEqual({ amount: 500, kinds: ["RAIN", "STREAK"] });
    expect(d.deliveryStreak).toBe(0);
  });

  it("la prime s'ajoute à la part du livreur, salarié compris", async () => {
    const order = { id: "o1", type: "PARCEL", status: "PICKED_UP", deliveryFee: 1000, extraFee: 0, driverId: "d1", paymentMethod: "CASH", fulfillment: "DELIVERY", restaurantId: null } as unknown as Order;
    const prismaFor = (employment: string) =>
      ({
        settings: { findFirst: async () => ({ ...base, raining: true, foodDriverCommission: 0, parcelDriverCommission: 80 }) },
        driver: { ...streakPrisma(0).driver, findUnique: async () => ({ employment }) },
      }) as unknown as PrismaClient;
    const free = await statusUpdate(prismaFor("FREELANCE"), order, "DELIVERED");
    expect(free.driverBonus).toBe(200);
    expect(free.driverBonusKinds).toBe("RAIN");
    expect(free.driverEarning).toBe(800 + 200);
    const staff = await statusUpdate(prismaFor("STAFF"), order, "DELIVERED");
    expect(staff.driverBonus).toBe(200);
    expect(staff.driverEarning).toBe(200);
  });
});
