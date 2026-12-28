import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { tableBillPaidAt } from "./tableSession.js";

// Fin de la session à table : addition marquée « Fait », ou commandes de la table toutes encaissées au comptoir.
function db(opts: { billDone?: string; counterPaid?: string; unpaid?: number }) {
  return {
    tableCall: { findFirst: async () => (opts.billDone ? { doneAt: new Date(opts.billDone) } : null) },
    order: {
      findFirst: async () => (opts.counterPaid ? { counterPaidAt: new Date(opts.counterPaid) } : null),
      count: async () => opts.unpaid ?? 0,
    },
  } as unknown as PrismaClient;
}
const table = { id: "t1", restaurantId: "r1", number: 4 };

describe("addition réglée", () => {
  it("rien de réglé : null", async () => {
    expect(await tableBillPaidAt(db({}), table)).toBeNull();
  });
  it("demande d'addition marquée « Fait »", async () => {
    expect(await tableBillPaidAt(db({ billDone: "2026-12-28T20:00:00Z", unpaid: 1 }), table)).toBe("2026-12-28T20:00:00.000Z");
  });
  it("encaissée au comptoir : compte seulement s'il ne reste rien à payer", async () => {
    expect(await tableBillPaidAt(db({ counterPaid: "2026-12-28T20:10:00Z", unpaid: 1 }), table)).toBeNull();
    expect(await tableBillPaidAt(db({ counterPaid: "2026-12-28T20:10:00Z", billDone: "2026-12-28T20:00:00Z" }), table)).toBe("2026-12-28T20:10:00.000Z");
  });
});
