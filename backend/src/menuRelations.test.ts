import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { menuRelations } from "./menuRelations.js";

// Carte de plus de 100 plats (Akif Fast Food, 122 plats) : D1 refuse plus de 100 valeurs par requête. Les variantes et
// suppléments sont donc lus par restaurant, jamais avec la liste des plats.
describe("variantes et suppléments d'une grande carte", () => {
  const calls: unknown[] = [];
  const prisma = {
    menuVariant: {
      findMany: async (args: unknown) => {
        calls.push(args);
        return [
          { id: "v1", menuItemId: "m1", name: "Grand", price: 7000, sortOrder: 0 },
          { id: "v2", menuItemId: "m1", name: "Petit", price: 5000, sortOrder: 1 },
        ];
      },
    },
    addon: {
      findMany: async (args: unknown) => {
        calls.push(args);
        return [
          { id: "a1", name: "Fromage", price: 500, imageUrl: "https://zedeka.test/photos/fromage.webp", available: true, menuItems: [{ id: "m1" }, { id: "m2" }] },
          { id: "a2", name: "Sauce", price: 200, available: false, menuItems: [{ id: "m1" }] },
        ];
      },
    },
  } as unknown as PrismaClient;

  it("filtre par restaurant et range par plat", async () => {
    const rel = await menuRelations(prisma, "r1");
    expect(JSON.stringify(calls)).not.toContain('"in"');
    expect(rel.variants("m1").map((v) => v.name)).toEqual(["Grand", "Petit"]);
    expect(rel.variants("m3")).toEqual([]);
    expect(rel.addons("m1").map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(rel.publicOf("m1")).toEqual({
      variants: [
        { id: "v1", name: "Grand", price: 7000 },
        { id: "v2", name: "Petit", price: 5000 },
      ],
      addons: [{ id: "a1", name: "Fromage", price: 500, imageUrl: "https://zedeka.test/photos/fromage.webp" }],
    });
    // La photo du supplément suit jusqu'à la fiche du plat du client.
    expect(rel.publicOf("m2").addons).toEqual([{ id: "a1", name: "Fromage", price: 500, imageUrl: "https://zedeka.test/photos/fromage.webp" }]);
  });
});
