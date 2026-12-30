import { describe, expect, it } from "vitest";
import { summarizeDirect } from "./directOrders.js";

describe("kit « Commandez chez nous »", () => {
  it("compte les commandes venues du QR et du lien, sans les annulées", () => {
    const s = summarizeDirect(
      [
        { via: "QR", status: "DELIVERED", subtotal: 3000 },
        { via: "QR", status: "CANCELLED", subtotal: 9000 },
        { via: "LIEN", status: "PENDING", subtotal: 2500 },
        { via: null, status: "DELIVERED", subtotal: 4000 },
      ],
      30,
    );
    expect(s).toEqual({ days: 30, qr: 1, link: 1, other: 1, directSales: 5500 });
  });
});
