import { describe, expect, it } from "vitest";
import { wrongPointPrice } from "./wrongPoint.js";

const o = { status: "PICKED_UP", deliveryFee: 500, total: 5500, paymentMethod: "CASH", paymentStatus: "UNPAID", flatRate: false, merchantId: null, payer: "SENDER" };

describe("point de livraison faux", () => {
  it("espèces : la différence s'ajoute à l'encaissement", () => {
    expect(wrongPointPrice(o, 1000)).toEqual({ applied: true, deliveryFee: 1000, total: 6000, diff: 500 });
  });
  it("jamais à la baisse ni dans la même tranche", () => {
    expect(wrongPointPrice(o, 500)).toMatchObject({ applied: false });
  });
  it("déjà payé, tarif boutique ou pas encore ramassé : pas de changement", () => {
    expect(wrongPointPrice({ ...o, paymentStatus: "PAID" }, 1500)).toMatchObject({ applied: false });
    expect(wrongPointPrice({ ...o, paymentMethod: "MOBILE_MONEY" }, 1500)).toMatchObject({ applied: false });
    expect(wrongPointPrice({ ...o, flatRate: true }, 1500)).toMatchObject({ applied: false });
    expect(wrongPointPrice({ ...o, status: "READY" }, 1500)).toMatchObject({ applied: false });
  });
  it("colis d'un marchand qui paie la livraison : le client ne paie pas plus", () => {
    expect(wrongPointPrice({ ...o, merchantId: "m1", total: 5000 }, 1000)).toEqual({ applied: true, deliveryFee: 1000, total: 5000, diff: 500 });
  });
});
