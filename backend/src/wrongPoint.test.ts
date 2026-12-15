import { describe, expect, it } from "vitest";
import { positionProblem, wrongPointPrice } from "./wrongPoint.js";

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

  // Audit du 15 décembre 2026 : jamais d'augmentation d'office pour une entreprise, ni sur un point inventé.
  it("commande facturée à une entreprise : pas de changement, l'équipe décide", () => {
    expect(wrongPointPrice({ ...o, companyId: "co1" }, 1500)).toMatchObject({ applied: false, reason: expect.stringContaining("entreprise") });
  });
  it("le point doit être à moins de 300 m de la dernière position reçue par le serveur, il y a moins de 5 min", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    const here = { latitude: 6.13, longitude: 1.22 };
    const fresh = { lastLatitude: 6.131, lastLongitude: 1.22, lastLocationAt: new Date(now.getTime() - 60_000) }; // ~110 m
    expect(positionProblem(here, fresh, now)).toBeNull();
    expect(positionProblem(here, { ...fresh, lastLatitude: 6.14 }, now)).toMatch(/loin/); // ~1,1 km
    expect(positionProblem(here, { ...fresh, lastLocationAt: new Date(now.getTime() - 6 * 60_000) }, now)).toMatch(/récemment/);
    expect(positionProblem(here, { lastLatitude: null, lastLongitude: null, lastLocationAt: null }, now)).toMatch(/récemment/);
    expect(positionProblem(here, null, now)).toMatch(/récemment/);
  });
});
