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

  // D1 refuse une table de plus de 100 colonnes (« too many columns ») : la migration échouerait en production.
  it("aucune table ne dépasse la limite de colonnes de D1", async () => {
    const prisma = await realDb();
    const tables = await prisma.$queryRawUnsafe<{ name: string }[]>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
    for (const { name } of tables) {
      const cols = await prisma.$queryRawUnsafe<unknown[]>(`PRAGMA table_info("${name}")`);
      expect(cols.length, name).toBeLessThanOrEqual(100);
    }
    await prisma.$disconnect();
  });
});
