import { describe, expect, it } from "vitest";
import { driverRates, feeSummary, subscriptionPeriod } from "./driverFee.js";

const settings = { foodDriverCommission: 100, parcelDriverCommission: 80 };

describe("part du livreur indépendant", () => {
  it("commission : réglages, ou pourcentage propre au livreur", () => {
    expect(driverRates({ feeMode: "COMMISSION", zedekaShare: null }, settings)).toEqual(settings);
    expect(driverRates({ feeMode: "COMMISSION", zedekaShare: 20 }, settings)).toEqual({ foodDriverCommission: 80, parcelDriverCommission: 80 });
    expect(driverRates(null, settings)).toEqual(settings);
  });
  it("abonnement : il garde tout", () => {
    expect(driverRates({ feeMode: "SUBSCRIPTION", zedekaShare: 30 }, settings)).toEqual({ foodDriverCommission: 100, parcelDriverCommission: 100 });
  });
  it("période : à la suite de l'abonnement en cours", () => {
    const now = new Date("2026-12-06T08:00:00Z");
    expect(subscriptionPeriod("MONTH", 1, null, now)).toEqual({ days: 30, startsAt: now, endsAt: new Date("2027-01-05T08:00:00Z") });
    const end = new Date("2026-12-08T00:00:00Z");
    expect(subscriptionPeriod("DAY", 5, end, now)).toEqual({ days: 5, startsAt: end, endsAt: new Date("2026-12-13T00:00:00Z") });
    // Abonnement fini : la nouvelle période part de maintenant.
    expect(subscriptionPeriod("DAY", 1, new Date("2026-12-01T00:00:00Z"), now).startsAt).toEqual(now);
  });
  it("résumé : abonnement non payé signalé", () => {
    const now = new Date("2026-12-06T08:00:00Z");
    expect(feeSummary({ feeMode: "SUBSCRIPTION", zedekaShare: null }, settings, [], now).subscriptionLate).toBe(true);
    expect(feeSummary({ feeMode: "SUBSCRIPTION", zedekaShare: null }, settings, [{ endsAt: new Date("2026-12-07T00:00:00Z") }], now).subscriptionLate).toBe(false);
    expect(feeSummary({ feeMode: "COMMISSION", zedekaShare: null }, settings, [], now)).toMatchObject({ mode: "COMMISSION", keepFood: 100, keepParcel: 80, subscriptionLate: false });
  });
});
