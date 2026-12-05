import { describe, expect, it } from "vitest";
import { needsFollowUp, salesScoreboard, stampsFor, statusChangeError, weekStart } from "./salesLeads.js";

const now = new Date("2026-12-04T10:00:00Z"); // vendredi

describe("prospects et partenariats des commerciaux", () => {
  it("actif seulement avec type, commercial et signature", () => {
    expect(statusChangeError("ACTIVE", { partnership: null, commercial: "Romeo", signedAt: now })).toMatch(/type/);
    expect(statusChangeError("ACTIVE", { partnership: "BTOB", commercial: null, signedAt: now })).toMatch(/commercial/);
    expect(statusChangeError("ACTIVE", { partnership: "BTOB", commercial: "Romeo", signedAt: null })).toMatch(/signé/);
    expect(statusChangeError("ACTIVE", { partnership: "BTOB", commercial: "Romeo", signedAt: now })).toBeNull();
    expect(statusChangeError("VISITED", { partnership: null, commercial: null, signedAt: null })).toBeNull();
  });

  it("dates de signature et d'activation posées une seule fois", () => {
    expect(stampsFor("SIGNED", { signedAt: null, activeAt: null }, now)).toEqual({ signedAt: now });
    expect(stampsFor("ACTIVE", { signedAt: now, activeAt: null }, now)).toEqual({ activeAt: now });
    expect(stampsFor("ACTIVE", { signedAt: now, activeAt: new Date("2026-11-01") }, now)).toEqual({});
    expect(stampsFor("LOST", { signedAt: null, activeAt: null }, now)).toEqual({});
  });

  it("à relancer après 7 jours sans action", () => {
    expect(needsFollowUp({ status: "CONTACTED", lastActionAt: new Date("2026-11-27T09:00:00Z") }, now)).toBe(true);
    expect(needsFollowUp({ status: "CONTACTED", lastActionAt: new Date("2026-11-28T09:00:00Z") }, now)).toBe(false);
    expect(needsFollowUp({ status: "ACTIVE", lastActionAt: new Date("2026-01-01") }, now)).toBe(false);
  });

  it("exclusifs du mois et BtoB de la semaine, par commercial", () => {
    expect(weekStart(now).toISOString().slice(0, 10)).toBe("2026-11-30");
    const board = salesScoreboard(
      [
        { commercial: "Romeo", partnership: "EXCLUSIVE", activeAt: new Date("2026-12-01") },
        { commercial: "Romeo", partnership: "EXCLUSIVE", activeAt: new Date("2026-11-30") },
        { commercial: "Romeo", partnership: "BTOB", activeAt: new Date("2026-12-02") },
        { commercial: "Romeo", partnership: "BTOB", activeAt: new Date("2026-11-29") },
        { commercial: "Ama", partnership: "BTOB", activeAt: null },
      ],
      { exclusiveMonth: 50, btobWeek: 5 },
      now,
    );
    expect(board).toEqual([{ commercial: "Romeo", exclusiveMonth: 1, btobWeek: 1, exclusiveTarget: 50, btobTarget: 5 }]);
  });
});
