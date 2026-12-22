import { describe, expect, it } from "vitest";
import { effectiveCommissionRate, minCommission, MIN_COMMISSION_RATE, withMinCommission } from "./util.js";

// Commission obligatoire de 5 % pour chaque restaurant et chaque marchand (décision de Rachade du 22 décembre 2026).
describe("commission obligatoire", () => {
  it("5 % minimum, arrondis au franc", () => {
    expect(MIN_COMMISSION_RATE).toBe(5);
    expect(minCommission(4000)).toBe(200);
    expect(minCommission(3330)).toBe(167);
    expect(minCommission(-10)).toBe(0);
  });
  it("un taux réglé plus bas (anciens commerces à 0 %) devient 5 %, un taux plus haut reste", () => {
    expect(effectiveCommissionRate(0)).toBe(5);
    expect(effectiveCommissionRate(null)).toBe(5);
    expect(effectiveCommissionRate(12)).toBe(12);
  });
  it("commande d'un restaurant ou d'un marchand : jamais sous 5 %", () => {
    expect(withMinCommission({ restaurantId: "r1", subtotal: 4000, commission: 0 }).commission).toBe(200);
    expect(withMinCommission({ merchantId: "m1", subtotal: 10000 }).commission).toBe(500);
    expect(withMinCommission({ restaurantId: "r1", subtotal: 4000, commission: 600 }).commission).toBe(600);
  });
  it("colis ou course d'un particulier : rien ne change", () => {
    expect(withMinCommission({ subtotal: 0, commission: 0 }).commission).toBe(0);
    expect(withMinCommission({ restaurantId: null, merchantId: null, subtotal: 3000 })).toEqual({ restaurantId: null, merchantId: null, subtotal: 3000 });
  });
});
