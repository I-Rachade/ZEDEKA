import type { Order, PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { deliveryBonus, staffBonusFor, type BonusSettings, type StaffBonusSettings } from "./driverBonus.js";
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

  it("la prime s'ajoute à la part du livreur ; le salarié a les primes de son contrat", async () => {
    const order = { id: "o1", type: "PARCEL", status: "PICKED_UP", deliveryFee: 700, extraFee: 0, driverId: "d1", paymentMethod: "CASH", fulfillment: "DELIVERY", restaurantId: null } as unknown as Order;
    const prismaFor = (employment: string, staffRainStreak = false, deliveredToday = 0) =>
      ({
        settings: { findFirst: async () => ({ ...base, ...contract, staffRainStreak, raining: true, foodDriverCommission: 0, parcelDriverCommission: 80 }) },
        driver: { ...streakPrisma(0).driver, findUnique: async () => ({ employment }) },
        order: { count: async () => deliveredToday },
      }) as unknown as PrismaClient;
    const free = await statusUpdate(prismaFor("FREELANCE"), order, "DELIVERED");
    expect(free.driverBonus).toBe(200);
    expect(free.driverBonusKinds).toBe("RAIN");
    expect(free.driverEarning).toBe(560 + 200);
    // Salarié, 1re course du jour : ni part, ni pluie (hors contrat), ni prime de contrat.
    const staff = await statusUpdate(prismaFor("STAFF"), order, "DELIVERED");
    expect(staff.driverBonus).toBe(0);
    expect(staff.driverEarning).toBe(0);
    // Salarié, 10e course du jour : frais de 700 F complétés à 1 000 F.
    const tenth = await statusUpdate(prismaFor("STAFF", false, 9), order, "DELIVERED");
    expect(tenth.driverBonus).toBe(1000);
    expect(tenth.driverBonusKinds).toBe("DAY_TENTH");
    // Pluie et série accordées aux salariés par l'équipe : elles s'ajoutent.
    const both = await statusUpdate(prismaFor("STAFF", true, 9), order, "DELIVERED");
    expect(both.driverBonus).toBe(1200);
    expect(both.driverBonusKinds).toBe("DAY_TENTH,RAIN");
  });
});

const contract: StaffBonusSettings = {
  staffTenthRank: 10,
  staffTenthMin: 1000,
  staffDayTier1Rank: 15,
  staffDayTier1Bonus: 1000,
  staffDayTier2Rank: 20,
  staffDayTier2Bonus: 1500,
  staffMonthRank: 300,
  staffMonthBonus: 10000,
};

describe("primes du contrat des livreurs salariés", () => {
  it("10e livraison du jour : les frais de la course, au moins 1 000 F", () => {
    expect(staffBonusFor(10, 10, 600, contract)).toEqual({ amount: 1000, kinds: ["DAY_TENTH"] });
    expect(staffBonusFor(10, 10, 1500, contract)).toEqual({ amount: 1500, kinds: ["DAY_TENTH"] });
    expect(staffBonusFor(9, 9, 1500, contract)).toEqual({ amount: 0, kinds: [] });
    expect(staffBonusFor(11, 11, 1500, contract)).toEqual({ amount: 0, kinds: [] });
  });

  it("paliers du jour : 1 000 F à la 15e, 1 500 F à la 20e", () => {
    expect(staffBonusFor(15, 40, 500, contract)).toEqual({ amount: 1000, kinds: ["DAY_TIER1"] });
    expect(staffBonusFor(20, 40, 500, contract)).toEqual({ amount: 1500, kinds: ["DAY_TIER2"] });
  });

  it("volume du mois : 10 000 F à la 300e livraison, une seule fois", () => {
    expect(staffBonusFor(3, 300, 500, contract)).toEqual({ amount: 10000, kinds: ["MONTH"] });
    expect(staffBonusFor(3, 301, 500, contract)).toEqual({ amount: 0, kinds: [] });
    expect(staffBonusFor(10, 300, 500, contract)).toEqual({ amount: 11000, kinds: ["DAY_TENTH", "MONTH"] });
  });

  it("rang ou montant à 0 : prime coupée", () => {
    const off = { ...contract, staffTenthRank: 0, staffDayTier1Bonus: 0, staffMonthRank: 0 };
    expect(staffBonusFor(10, 300, 500, off)).toEqual({ amount: 0, kinds: [] });
    expect(staffBonusFor(15, 15, 500, off)).toEqual({ amount: 0, kinds: [] });
  });
});
