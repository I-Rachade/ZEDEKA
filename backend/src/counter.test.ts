import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { CounterError, counterLabels, createCounterOrder } from "./counter.js";
import { restaurantRoleMay } from "./restaurantTeam.js";

// Caisse comptoir : commande saisie par l'équipe pour un client présent, déjà acceptée et partie en cuisine.
function db(stock: number | null = null, kind = "RESTAURANT") {
  const orders: Record<string, unknown>[] = [];
  const prisma = {
    restaurant: { findUnique: async () => ({ id: "r1", name: "Chez Ama", kind, zoneId: "z-be", latitude: 6.13, longitude: 1.23 }) },
    zone: { findUnique: async () => ({ id: "z-be", name: "Bè", active: true }), findFirst: async () => null },
    menuItem: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        [{ id: "m1", name: "Riz sauce", price: 2000, variants: [], addons: [], stock }].filter((m) => where.id.in.includes(m.id)),
      updateMany: async () => ({ count: stock === null || stock > 0 ? 1 : 0 }),
    },
    addon: { findMany: async () => [] },
    order: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const o = { id: `o${orders.length + 1}`, ...data };
        orders.push(o);
        return o;
      },
      findFirst: async () => null,
    },
  } as unknown as PrismaClient;
  return { prisma, orders };
}

const cashier = { role: "CASHIER" as const, memberId: "u1", name: "Afi" };
const base = { mode: "A_EMPORTER" as const, customerName: "", paid: false, prepMinutes: 15, items: [{ menuItemId: "m1", quantity: 2 }] };

describe("caisse comptoir", () => {
  it("la caissière peut saisir une commande", () => {
    expect(restaurantRoleMay("CASHIER", "POST", "/counter-orders")).toBe(true);
    expect(restaurantRoleMay("CASHIER", "POST", "/kiosk")).toBe(false);
  });

  it("noms et adresses selon sur place, table ou à emporter", () => {
    expect(counterLabels({ mode: "A_EMPORTER", customerName: "" }, "Chez Ama")).toEqual({ customerName: "Comptoir, à emporter", address: "Comptoir, à emporter chez Chez Ama" });
    expect(counterLabels({ mode: "SUR_PLACE", tableNumber: 4, customerName: "Kofi" }, "Chez Ama")).toEqual({ customerName: "Kofi", address: "Sur place, table 4 chez Chez Ama" });
    expect(counterLabels({ mode: "SUR_PLACE", customerName: "" }, "Chez Ama").customerName).toBe("Comptoir, sur place");
  });

  it("encaissée tout de suite : en cuisine, payée, sans frais, commission obligatoire de 5 %, qui a encaissé gardé", async () => {
    const { prisma, orders } = db();
    const now = new Date("2026-12-11T12:00:00Z");
    await createCounterOrder(prisma, "r1", cashier, { ...base, paid: true }, now);
    expect(orders[0]).toMatchObject({
      source: "COUNTER",
      fulfillment: "PICKUP",
      status: "PREPARING",
      prepMinutes: 15,
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      counterPaidBy: "Afi",
      counterPaidAt: now,
      confirmedBy: "Afi",
      confirmedByRole: "CASHIER",
      subtotal: 4000,
      total: 4000,
      deliveryFee: 0,
      commission: 200, // commission obligatoire de 5 % (22 décembre 2026)
      customerPhone: "",
    });
  });

  it("à encaisser plus tard, avec numéro de table", async () => {
    const { prisma, orders } = db();
    await createCounterOrder(prisma, "r1", cashier, { ...base, mode: "SUR_PLACE", tableNumber: 3 });
    expect(orders[0]).toMatchObject({ paymentStatus: "UNPAID", counterPaidBy: null, tableNumber: 3 });
  });

  it("boutique : la vente est prête à remettre, pas en cuisine", async () => {
    const { prisma, orders } = db(null, "SHOP");
    const now = new Date("2026-12-11T12:00:00Z");
    await createCounterOrder(prisma, "r1", cashier, { ...base, paid: true }, now);
    expect(orders[0]).toMatchObject({ status: "READY", readyAt: now, paymentStatus: "PAID" });
  });

  it("plat inconnu : erreur lisible, rien de créé", async () => {
    const { prisma, orders } = db();
    await expect(createCounterOrder(prisma, "r1", cashier, { ...base, items: [{ menuItemId: "zz", quantity: 1 }] })).rejects.toBeInstanceOf(CounterError);
    expect(orders).toHaveLength(0);
  });
});
