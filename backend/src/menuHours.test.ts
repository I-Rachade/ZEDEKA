import { describe, expect, it } from "vitest";
import { serveLabel, servedAt } from "./menuHours.js";

const at = (iso: string) => new Date(iso);
const rule = (serveDays = "", serveFrom: string | null = null, serveUntil: string | null = null) => ({ serveDays, serveFrom, serveUntil });

describe("menu du jour", () => {
  it("sans règle, le plat est toujours servi", () => {
    expect(servedAt(rule(), at("2026-12-30T03:00:00Z"))).toBe(true);
  });
  it("respecte les jours (30/12/2026 = mercredi)", () => {
    expect(servedAt(rule("1,3"), at("2026-12-30T12:00:00Z"))).toBe(true);
    expect(servedAt(rule("1,5"), at("2026-12-30T12:00:00Z"))).toBe(false);
  });
  it("respecte les heures, y compris après minuit", () => {
    expect(servedAt(rule("", "11:30", "15:00"), at("2026-12-30T11:30:00Z"))).toBe(true);
    expect(servedAt(rule("", "11:30", "15:00"), at("2026-12-30T15:00:00Z"))).toBe(false);
    expect(servedAt(rule("", "20:00", "02:00"), at("2026-12-30T01:00:00Z"))).toBe(true);
    expect(servedAt(rule("", "20:00", "02:00"), at("2026-12-30T12:00:00Z"))).toBe(false);
  });
  it("décrit la règle en clair", () => {
    expect(serveLabel(rule("1,3", "11:30", "15:00"))).toBe("lun., mer. de 11:30 à 15:00");
    expect(serveLabel(rule())).toBe("tous les jours");
  });
});
