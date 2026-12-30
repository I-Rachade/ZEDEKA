import { describe, expect, it } from "vitest";
import { dayResult } from "./shopExpenses.js";

const sale = (subtotal: number, commission: number) => ({ subtotal, commission, discount: 0, promoPayer: null, fulfillment: "DELIVERY", paymentMethod: "CASH" });

describe("dépenses et reste de la journée", () => {
  it("ventes nettes moins dépenses, par catégorie", () => {
    const r = dayResult(
      [sale(10000, 500), sale(5000, 250)],
      [
        { category: "MARCHE", amount: 6000 },
        { category: "GAZ", amount: 1500 },
        { category: "MARCHE", amount: 1000 },
      ],
    );
    expect(r).toEqual({
      orders: 2,
      gross: 15000,
      net: 14250,
      spent: 8500,
      left: 5750,
      byCategory: [
        { category: "MARCHE", amount: 7000 },
        { category: "GAZ", amount: 1500 },
      ],
    });
  });
});
