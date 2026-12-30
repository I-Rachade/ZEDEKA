import { describe, expect, it } from "vitest";
import { closingGap, summarizeCash } from "./cashClosing.js";

describe("clôture de caisse du soir", () => {
  it("additionne les encaissements par personne, sans les annulées", () => {
    const r = summarizeCash([
      { counterPaidBy: "Afi", total: 3000, paymentMethod: "CASH", status: "DELIVERED" },
      { counterPaidBy: "Afi", total: 1500, paymentMethod: "CASH", status: "READY" },
      { counterPaidBy: "Kossi", total: 5000, paymentMethod: "CASH", status: "DELIVERED" },
      { counterPaidBy: "Kossi", total: 9000, paymentMethod: "CASH", status: "CANCELLED" },
      { counterPaidBy: null, total: 700, paymentMethod: "CASH", status: "DELIVERED" },
    ]);
    expect(r).toEqual({
      tickets: 4,
      cashSales: 10200,
      byCashier: [
        { name: "Kossi", tickets: 1, total: 5000 },
        { name: "Afi", tickets: 2, total: 4500 },
        { name: "Sans nom", tickets: 1, total: 700 },
      ],
    });
  });

  it("calcule l'écart entre le tiroir et l'attendu", () => {
    expect(closingGap(10000, 25000, 34500)).toBe(-500);
    expect(closingGap(0, 12000, 12000)).toBe(0);
  });
});
