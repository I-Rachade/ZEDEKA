import { describe, expect, it } from "vitest";
import { addMonths, bagBalance } from "./driverBag.js";

const bag = { issuedAt: new Date("2026-12-04T00:00:00Z"), startFee: 2000, monthlyFee: 1000, returnedAt: null };

describe("sac des livreurs indépendants", () => {
  it("forfait de départ dû à la remise, pour les 2 premiers mois", () => {
    expect(bagBalance(bag, [], new Date("2026-12-04T10:00:00Z"))).toMatchObject({ due: 2000, owed: 2000, late: false });
    expect(bagBalance(bag, [{ amount: 2000 }], new Date("2027-03-03T10:00:00Z"))).toMatchObject({ due: 2000, owed: 0, late: false });
  });

  it("1 000 F à la fin du 3e mois, puis chaque mois", () => {
    expect(bagBalance(bag, [{ amount: 2000 }], new Date("2027-03-04T10:00:00Z"))).toMatchObject({ due: 3000, owed: 1000, late: false });
    expect(bagBalance(bag, [{ amount: 2000 }], new Date("2027-04-05T10:00:00Z"))).toMatchObject({ due: 4000, owed: 2000 });
  });

  it("en retard 7 jours après une échéance non payée", () => {
    expect(bagBalance(bag, [{ amount: 2000 }], new Date("2027-03-11T00:00:00Z")).late).toBe(false);
    expect(bagBalance(bag, [{ amount: 2000 }], new Date("2027-03-11T01:00:00Z")).late).toBe(true);
    expect(bagBalance(bag, [], new Date("2026-12-12T00:00:00Z")).late).toBe(true);
  });

  it("sac rendu : plus rien ne court", () => {
    const back = { ...bag, returnedAt: new Date("2027-02-01T00:00:00Z") };
    expect(bagBalance(back, [{ amount: 2000 }], new Date("2027-08-01T00:00:00Z"))).toMatchObject({ due: 2000, owed: 0, next: null });
  });

  it("dates anniversaires en fin de mois", () => {
    expect(addMonths(new Date("2026-11-30T00:00:00Z"), 3).toISOString().slice(0, 10)).toBe("2027-02-28");
  });
});
