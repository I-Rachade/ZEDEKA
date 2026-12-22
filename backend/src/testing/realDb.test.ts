import { describe, expect, it } from "vitest";
import { realDb } from "./realDb.js";

describe("base de test avec toutes les migrations", () => {
  it("se monte et accepte un portefeuille", async () => {
    const prisma = await realDb();
    const w = await prisma.wallet.create({ data: { ownerType: "CUSTOMER", ownerId: "c1" } });
    await prisma.walletEntry.create({ data: { walletId: w.id, kind: "TOPUP", amount: 500, key: "k1" } });
    expect((await prisma.wallet.findUnique({ where: { id: w.id } }))?.balance).toBe(500);
    await prisma.$disconnect();
  });
});
