import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { issueToken } from "./auth.js";
import { billingError, monthOf, monthRange, spentThisMonth } from "./companies.js";
import type { Notifier } from "./notify.js";
import { cashDue } from "./driver.js";
import { closeExpiredGroups, groupOrderPublicRouter, mergeLines } from "./routes/companyRoutes.js";

describe("comptes entreprise", () => {
  it("mois : bornes en UTC, décembre passe à janvier", () => {
    expect(monthRange("2026-11")).toEqual({ from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-01T00:00:00Z") });
    expect(monthRange("2026-12").to).toEqual(new Date("2027-01-01T00:00:00Z"));
    expect(monthOf(new Date("2026-11-30T23:59:00Z"))).toBe("2026-11");
  });

  it("commande facturée à l'entreprise : rien à encaisser", () => {
    expect(cashDue({ paymentMethod: "CASH", paymentStatus: "UNPAID", total: 5000, companyId: "co1" })).toBe(0);
    expect(cashDue({ paymentMethod: "CASH", paymentStatus: "UNPAID", total: 5000, companyId: null })).toBe(5000);
  });

  function db(limit: number, spent: number) {
    return {
      companyMember: {
        findMany: async ({ where }: { where: { phone: string } }) =>
          where.phone === "+22890112233" ? [{ company: { id: "co1", name: "Ecobank", kind: "OFFICE", monthlyLimit: limit } }] : [],
      },
      // Livrées ce mois : `spent` ; en cours : rien (voir spentThisMonth).
      order: { aggregate: async ({ where }: { where: { status: unknown } }) => ({ _sum: { total: where.status === "DELIVERED" ? spent : 0 } }) },
    } as unknown as PrismaClient;
  }

  it("facturation : membre requis, plafond du mois respecté", async () => {
    expect(await billingError(db(0, 0), "co1", null, 1000)).toBe("Connectez-vous pour facturer à votre entreprise");
    expect(await billingError(db(0, 0), "co1", "+22899999999", 1000)).toBe("Votre numéro n'est pas inscrit dans ce compte entreprise");
    expect(await billingError(db(0, 900_000), "co1", "+22890112233", 50_000)).toBeNull();
    expect(await billingError(db(100_000, 90_000), "co1", "+22890112233", 5_000)).toBeNull();
    expect(await billingError(db(100_000, 90_000), "co1", "+22890112233", 15_000)).toMatch(/^Plafond mensuel de l'entreprise atteint/);
  });
});

describe("commandes groupées", () => {
  const menu = [
    { id: "m1", name: "Riz sauce", price: 1500, variants: [], addons: [], options: [], stock: null },
    { id: "m2", name: "Attiéké poisson", price: 2000, variants: [], addons: [], options: [], stock: null },
  ];

  function fake(status = "OPEN", opts: { companyId?: string; closeAfterRead?: boolean; secret?: string; memberPhone?: string } = {}) {
    const lines: Record<string, unknown>[] = [];
    const state = { status };
    const prisma = {
      groupOrder: {
        findUnique: async ({ where }: { where: { code: string } }) => {
          if (where.code !== "ZG-ABCD-EFGH") return null;
          const row = { id: "g1", code: "ZG-ABCD-EFGH", restaurantId: "r1", status: state.status, companyId: opts.companyId ?? null, deadline: null, _count: { lines: lines.length } };
          // Envoi par l'organisateur juste après la lecture : la part arrive trop tard.
          if (opts.closeAfterRead) state.status = "SUBMITTING";
          return row;
        },
        count: async ({ where }: { where: { status: string } }) => (state.status === where.status ? 1 : 0),
      },
      customer: { findUnique: async () => ({ phone: "+22890112233", deletedAt: null, sessionsValidFrom: null }) },
      companyMember: {
        findMany: async ({ where }: { where: { phone: string } }) => (where.phone === opts.memberPhone ? [{ company: { id: "co1", name: "Ecobank", kind: "OFFICE", monthlyLimit: 0 } }] : []),
      },
      menuItem: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => menu.filter((m) => where.id.in.includes(m.id)) },
      groupOrderLine: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `l${lines.length + 1}`, ...data };
          lines.push(row);
          return row;
        },
        deleteMany: async ({ where }: { where: { id: string; editKeyHash?: string } }) => {
          const i = lines.findIndex((l) => l.id === where.id && (where.editKeyHash === undefined || l.editKeyHash === where.editKeyHash));
          if (i < 0) return { count: 0 };
          lines.splice(i, 1);
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient;
    const app = express();
    app.use(express.json());
    app.use(groupOrderPublicRouter(prisma, { secret: opts.secret }));
    return { app, lines, prisma };
  }

  it("chacun ajoute sa part, prix recalculés par le serveur, retrait avec sa clé seulement", async () => {
    const { app, lines } = fake();
    const r = await request(app)
      .post("/group-orders/zg-abcd-efgh/lines")
      .send({ participant: "Afi", items: [{ menuItemId: "m1", quantity: 2 }] })
      .expect(201);
    expect(r.body.subtotal).toBe(3000);
    expect(lines).toHaveLength(1);
    await request(app).delete(`/group-orders/ZG-ABCD-EFGH/lines/${r.body.id}`).set("x-edit-key", "A".repeat(22)).expect(403);
    await request(app).delete(`/group-orders/ZG-ABCD-EFGH/lines/${r.body.id}`).set("x-edit-key", r.body.editKey).expect(200);
    expect(lines).toHaveLength(0);
  });

  it("plat inconnu ou commande fermée : refusé", async () => {
    await request(fake().app).post("/group-orders/ZG-ABCD-EFGH/lines").send({ participant: "Afi", items: [{ menuItemId: "zz", quantity: 1 }] }).expect(400);
    await request(fake("SUBMITTED").app).post("/group-orders/ZG-ABCD-EFGH/lines").send({ participant: "Afi", items: [{ menuItemId: "m1", quantity: 1 }] }).expect(409);
  });

  it("envoi : panier fusionné et récapitulatif « qui a pris quoi »", async () => {
    const { prisma } = fake();
    const merged = await mergeLines(prisma, "r1", [
      { id: "a", participant: "Afi", items: JSON.stringify([{ menuItemId: "m1", quantity: 2 }]), subtotal: 3000 },
      { id: "b", participant: "Koffi", items: JSON.stringify([{ menuItemId: "m2", quantity: 1 }, { menuItemId: "m1", quantity: 1 }]), subtotal: 3500 },
    ]);
    expect(merged.items).toHaveLength(3);
    expect(merged.who).toEqual(["Afi : 2 × Riz sauce", "Koffi : 1 × Attiéké poisson, 1 × Riz sauce"]);
  });
});

// Audit du 15 décembre 2026 : commandes groupées et plafond des entreprises.
describe("commandes groupées : parts, fermeture et facturation", () => {
  const menu = [{ id: "m1", name: "Riz sauce", price: 1500, variants: [], addons: [], options: [], stock: null }];
  const SECRET = "s".repeat(64);
  function app(opts: { status?: string; companyId?: string; closeAfterRead?: boolean; memberPhone?: string } = {}) {
    const lines: Record<string, unknown>[] = [];
    const state = { status: opts.status ?? "OPEN" };
    const prisma = {
      groupOrder: {
        findUnique: async () => {
          const row = { id: "g1", code: "ZG-ABCD-EFGH", restaurantId: "r1", status: state.status, companyId: opts.companyId ?? null, deadline: null, _count: { lines: lines.length } };
          if (opts.closeAfterRead) state.status = "SUBMITTING";
          return row;
        },
        count: async ({ where }: { where: { status: string } }) => (state.status === where.status ? 1 : 0),
      },
      customer: { findUnique: async () => ({ phone: "+22890112233", deletedAt: null, sessionsValidFrom: null }) },
      companyMember: {
        findMany: async ({ where }: { where: { phone: string } }) => (where.phone === opts.memberPhone ? [{ company: { id: "co1", name: "Ecobank", kind: "OFFICE", monthlyLimit: 0 } }] : []),
      },
      menuItem: { findMany: async () => menu },
      addon: { findMany: async () => [] },
      groupOrderLine: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `l${lines.length + 1}`, ...data };
          lines.push(row);
          return row;
        },
        deleteMany: async ({ where }: { where: { id: string } }) => {
          const i = lines.findIndex((l) => l.id === where.id);
          if (i >= 0) lines.splice(i, 1);
          return { count: i >= 0 ? 1 : 0 };
        },
      },
    } as unknown as PrismaClient;
    const a = express();
    a.use(express.json());
    a.use(groupOrderPublicRouter(prisma, { secret: SECRET }));
    return { app: a, lines };
  }
  const part = { participant: "Afi", items: [{ menuItemId: "m1", quantity: 1 }] };

  it("part arrivée pendant l'envoi : retirée et refusée (409), jamais perdue en silence", async () => {
    const { app: a, lines } = app({ closeAfterRead: true });
    const r = await request(a).post("/group-orders/ZG-ABCD-EFGH/lines").send(part);
    expect(r.status).toBe(409);
    expect(lines).toHaveLength(0);
  });

  it("commande facturée à une entreprise : part refusée sans compte, ou d'un numéro hors de l'entreprise", async () => {
    await request(app({ companyId: "co1", memberPhone: "+22890112233" }).app).post("/group-orders/ZG-ABCD-EFGH/lines").send(part).expect(403);
    const token = issueToken(SECRET, Date.now(), "customer", "c1", 60_000);
    const outsider = await request(app({ companyId: "co1", memberPhone: "+22899999999" }).app).post("/group-orders/ZG-ABCD-EFGH/lines").set("Authorization", `Bearer ${token}`).send(part);
    expect(outsider.status).toBe(403);
    expect(outsider.body.error).toMatch(/^Commande facturée à une entreprise/);
    await request(app({ companyId: "co1", memberPhone: "+22890112233" }).app).post("/group-orders/ZG-ABCD-EFGH/lines").set("Authorization", `Bearer ${token}`).send(part).expect(201);
  });

  it("heure limite : fermée sans envoi automatique, organisateur prévenu une seule fois", async () => {
    const groups = [{ id: "g1", code: "ZG-ABCD-EFGH", hostCustomerId: "c1", status: "OPEN", _count: { lines: 3 } }];
    const pushes: { to: string; title: string }[] = [];
    const prisma = {
      groupOrder: {
        findMany: async () => groups.filter((g) => g.status === "OPEN"),
        updateMany: async ({ where, data }: { where: { id: string; status: string }; data: { status: string } }) => {
          const g = groups.find((x) => x.id === where.id && x.status === where.status);
          if (g) g.status = data.status;
          return { count: g ? 1 : 0 };
        },
      },
    } as unknown as PrismaClient;
    const notifier = { push: async (_k: string, to: string, p: { title: string }) => void pushes.push({ to, title: p.title }) } as unknown as Notifier;
    expect(await closeExpiredGroups(prisma, notifier, new Date())).toBe(1);
    expect(groups[0].status).toBe("CLOSED");
    expect(pushes).toEqual([{ to: "c1", title: "Commande groupée ZG-ABCD-EFGH fermée" }]);
    expect(await closeExpiredGroups(prisma, notifier, new Date())).toBe(0);
  });
});

describe("plafond des entreprises compté comme la facture", () => {
  it("livrées ce mois (date de livraison) plus en cours passées ce mois", async () => {
    const wheres: Record<string, unknown>[] = [];
    const prisma = {
      order: {
        aggregate: async ({ where }: { where: Record<string, unknown> }) => {
          wheres.push(where);
          return { _sum: { total: where.status === "DELIVERED" ? 10_000 : 2_500 } };
        },
      },
    } as unknown as PrismaClient;
    expect(await spentThisMonth(prisma, "co1", new Date("2026-12-15T10:00:00Z"))).toBe(12_500);
    const month = { gte: new Date("2026-12-01T00:00:00Z"), lt: new Date("2027-01-01T00:00:00Z") };
    expect(wheres).toContainEqual({ companyId: "co1", status: "DELIVERED", deliveredAt: month });
    expect(wheres).toContainEqual({ companyId: "co1", status: { notIn: ["DELIVERED", "CANCELLED"] }, createdAt: month });
  });
});
