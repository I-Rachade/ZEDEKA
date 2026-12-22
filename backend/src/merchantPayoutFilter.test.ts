import { describe, expect, it } from "vitest";
import { unpaidWhere } from "./routes/adminMerchants.js";

// Audit du 15 décembre 2026 : un colis n'est reversé à la boutique qu'une fois son argent chez Zedeka.
describe("reversements des boutiques", () => {
  it("seulement les colis livrés dont les espèces sont remises, payés en ligne, ou sans rien à encaisser", () => {
    expect(unpaidWhere("m1")).toEqual({
      merchantId: "m1",
      status: "DELIVERED",
      merchantPayoutId: null,
      walletSplitAt: null,
      OR: [{ cashCollectionId: { not: null } }, { paymentStatus: "PAID" }, { total: 0 }],
    });
    expect(unpaidWhere().merchantId).toEqual({ not: null });
  });
});

describe("tarif du live d'un marchand (audit du 15 décembre 2026)", () => {
  const appAs = async (role: string) => {
    const express = (await import("express")).default;
    const { adminMerchantsRouter } = await import("./routes/adminMerchants.js");
    const updates: unknown[] = [];
    const prisma = {
      merchant: {
        findUnique: async () => ({ liveFeeMode: "COMMISSION", liveCommissionRate: 10, liveMonthlyFee: null }),
        update: async ({ data }: { data: unknown }) => (updates.push(data), { id: "m1" }),
      },
    } as never;
    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.staff = { id: "s1", name: "Esi", role };
      next();
    });
    app.use(adminMerchantsRouter(prisma));
    return { app, updates };
  };

  it("l'adjoint suspend une boutique mais ne change pas le tarif ; le directeur, oui", async () => {
    const request = (await import("supertest")).default;
    const deputy = await appAs("DEPUTY");
    await request(deputy.app).patch("/merchants/m1").send({ active: false, liveCommissionRate: 10 }).expect(201);
    await request(deputy.app).patch("/merchants/m1").send({ liveFeeMode: "FIXED", liveMonthlyFee: 20000 }).expect(403);
    expect(deputy.updates).toHaveLength(1);
    const director = await appAs("DIRECTOR");
    await request(director.app).patch("/merchants/m1").send({ liveFeeMode: "FIXED", liveMonthlyFee: 20000 }).expect(201);
  });
});
