import { describe, expect, it } from "vitest";
import { dailyRetention, driverRates, feeSummary, lomeDay, spreadRetention, subscriptionPeriod } from "./driverFee.js";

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
  it("retenue de fin de journée : 600 F sur les gains du jour", () => {
    // Abonnement payé au bureau : rien n'est retenu.
    expect(dailyRetention({ dayPrice: 600, paidCovers: true, alreadyRetained: 0, earning: 3000 })).toBe(0);
    // Journée normale : 600 F retenus.
    expect(dailyRetention({ dayPrice: 600, paidCovers: false, alreadyRetained: 0, earning: 3000 })).toBe(600);
    // Journée sans course : rien. Gains plus petits que 600 F : on retient ce qu'il a gagné.
    expect(dailyRetention({ dayPrice: 600, paidCovers: false, alreadyRetained: 0, earning: 0 })).toBe(0);
    expect(dailyRetention({ dayPrice: 600, paidCovers: false, alreadyRetained: 0, earning: 500 })).toBe(500);
    // Deuxième passage : seul ce qui manque.
    expect(dailyRetention({ dayPrice: 600, paidCovers: false, alreadyRetained: 500, earning: 1000 })).toBe(100);
    expect(dailyRetention({ dayPrice: 600, paidCovers: false, alreadyRetained: 600, earning: 1500 })).toBe(0);
  });
  it("retenue répartie sur les dernières courses, sans part négative", () => {
    expect(spreadRetention([{ id: "c", earning: 1000 }, { id: "b", earning: 500 }], 600)).toEqual([{ id: "c", minus: 600 }]);
    expect(spreadRetention([{ id: "c", earning: 500 }, { id: "b", earning: 0 }, { id: "a", earning: 1000 }], 600)).toEqual([
      { id: "c", minus: 500 },
      { id: "a", minus: 100 },
    ]);
  });
  it("journée de Lomé : de minuit à minuit (UTC+0)", () => {
    expect(lomeDay(new Date("2026-12-10T23:30:00Z"))).toEqual({ start: new Date("2026-12-10T00:00:00Z"), end: new Date("2026-12-11T00:00:00Z") });
  });
});
