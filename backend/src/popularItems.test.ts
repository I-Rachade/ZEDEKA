import { describe, expect, it } from "vitest";
import { pickPopular } from "./popularItems.js";

describe("plats les plus commandés", () => {
  it("garde les 5 plus commandés encore à la carte, au moins 3 fois", () => {
    const rows = [
      { menuItemId: "burger", quantity: 40 },
      { menuItemId: "shawarma", quantity: 55 },
      { menuItemId: "retire", quantity: 30 },
      { menuItemId: "rare", quantity: 2 },
      ...["a", "b", "c", "d"].map((id, i) => ({ menuItemId: id, quantity: 10 - i })),
    ];
    const available = new Set(["burger", "shawarma", "rare", "a", "b", "c", "d"]);
    expect(pickPopular(rows, available)).toEqual(["shawarma", "burger", "a", "b", "c"]);
  });

  it("rien pour un restaurant sans assez de commandes", () => {
    expect(pickPopular([{ menuItemId: "x", quantity: 1 }], new Set(["x"]))).toEqual([]);
  });
});
