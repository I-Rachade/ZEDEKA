import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { saveMenuOrder } from "./menuOrder.js";

function setup(items: { id: string; sortOrder: number }[]) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const prisma = {
    menuItem: { findMany: async () => items },
    $executeRawUnsafe: async (sql: string, ...params: unknown[]) => calls.push({ sql, params }),
  } as unknown as PrismaClient;
  return { prisma, calls };
}

describe("ordre de la carte", () => {
  it("donne à chaque plat sa place et ne réécrit que ceux qui bougent", async () => {
    const { prisma, calls } = setup([
      { id: "a", sortOrder: 0 },
      { id: "b", sortOrder: 1 },
      { id: "c", sortOrder: 2 },
    ]);
    expect(await saveMenuOrder(prisma, "r1", ["c", "b", "a"])).toEqual({ updated: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0].params).toEqual(["c", 0, "a", 2, "r1", "c", "a"]);
    expect(calls[0].sql).toContain(`WHERE "restaurantId" = ?`);
  });

  it("ignore les plats d'un autre restaurant et garde les oubliés à la fin", async () => {
    const { prisma, calls } = setup([
      { id: "a", sortOrder: 0 },
      { id: "b", sortOrder: 0 },
    ]);
    await saveMenuOrder(prisma, "r1", ["b", "x"]);
    expect(calls[0].params).toEqual(["a", 1, "r1", "a"]);
  });

  it("découpe les grandes cartes sous la limite de 100 valeurs de D1", async () => {
    const items = Array.from({ length: 70 }, (_, i) => ({ id: `p${i}`, sortOrder: 0 }));
    const { prisma, calls } = setup(items);
    await saveMenuOrder(prisma, "r1", items.map((m) => m.id).reverse());
    expect(calls.length).toBe(3);
    for (const c of calls) expect(c.params.length).toBeLessThanOrEqual(100);
  });
});
