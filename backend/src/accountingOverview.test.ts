import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { adminAccountingRouter } from "./routes/adminAccounting.js";

// Synthèse de la comptabilité (audit du 15 décembre 2026) : commandes comptées à la livraison, et les autres flux
// d'argent ajoutés à la réponse sans changer les anciens champs.
function setup() {
  const calls: Record<string, unknown[]> = {};
  const sums: Record<string, number> = {
    merchantPayout: 40_000,
    mobilePayment: 12_000,
    plusPayment: 3_000,
    sponsorPayment: 20_000,
    driverSubscription: 5_000,
    driverBagPayment: 2_000,
    driverChallengeReward: 1_500,
  };
  const delegate = (name: string) => ({
    findMany: async (args: unknown) => {
      (calls[name] ??= []).push(args);
      if (name === "partnerOrder") return [{ order: { paymentMethod: "CASH", paymentStatus: "UNPAID", total: 7_000, companyId: null } }];
      if (name === "restaurant") return [{ id: "r1", name: "Chez Ama", phone: "+22890000000", liveMonthlyFee: 25_000 }];
      if (name === "order") return [{ deliveryFee: 1000, extraFee: 0, discount: 0, promoPayer: null, commission: 500, driverEarning: 600, total: 6000 }];
      return [];
    },
    aggregate: async () => ({ _sum: new Proxy({}, { get: () => sums[name] ?? 0 }), _count: { _all: sums[name] ? 1 : 0 } }),
    groupBy: async () => (name === "mobileTransfer" ? [{ kind: "RESTAURANT", _sum: { amount: 30_000 }, _count: { _all: 1 } }, { kind: "DRIVER", _sum: { amount: 8_000 }, _count: { _all: 2 } }] : []),
  });
  const prisma = new Proxy({}, { get: (_t, name: string) => delegate(name) }) as unknown as PrismaClient;
  const app = express();
  app.use(express.json());
  app.use(adminAccountingRouter(prisma));
  return { app, calls };
}

describe("synthèse de la comptabilité", () => {
  it("compte les commandes à la livraison et ajoute versements, paiements, abonnements, primes et live", async () => {
    const { app, calls } = setup();
    const res = await request(app).get("/accounting/overview?from=2026-12-01&to=2026-12-31").expect(200);
    expect((calls.order[0] as { where: Record<string, unknown> }).where).toHaveProperty("deliveredAt");
    expect(res.body.platform).toMatchObject({
      deliveredOrders: 1,
      merchantPayouts: 40_000,
      mobileTransfersSent: 38_000,
      mobileTransfersToRestaurants: 30_000,
      mobileTransfersToDrivers: 8_000,
      mobilePaymentsIn: 12_000,
      plusCollected: 3_000,
      sponsorsCollected: 20_000,
      driverSubscriptionsCollected: 5_000,
      bagPaymentsCollected: 2_000,
      challengeRewardsPaid: 1_500,
      partnerCodRemitted: 7_000,
      liveMonthlyFees: 25_000,
    });
  });

  it("liste le forfait mensuel du live avec les abonnements à facturer", async () => {
    const { app } = setup();
    const res = await request(app).get("/accounting/subscriptions").expect(200);
    expect(res.body.rows.find((r: { type: string }) => r.type === "LIVE")).toMatchObject({ name: "Chez Ama", monthlyFee: 25_000 });
  });
});
