import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { hashPartnerToken, newPartnerToken } from "./partnerApi.js";

// Garde-fous de l'API 2 (courses Zedeka prises par les livreurs du partenaire) : clé, course rendue, course
// réattribuée à un livreur Zedeka, repas pas encore prêt.
describe("API partenaires : sécurité des routes", () => {
  const key = newPartnerToken();
  const partner = { id: "p1", name: "Asigame Live", keyHash: key.hash, active: true, priorityWindowSec: 60 };

  const appWith = (opts: { linkFound?: boolean; updateCount?: number; deliveryCode?: string | null; codeFails?: number } = {}) => {
    const lookups: Record<string, unknown>[] = [];
    const writes: Record<string, unknown>[] = [];
    // Codes faux comptés par la base : increment seulement sous la limite (where codeFails lt), comme SQLite.
    let codeFails = opts.codeFails ?? 0;
    const prisma = {
      apiPartner: { findUnique: async ({ where }: { where: { keyHash: string } }) => (where.keyHash === partner.keyHash ? partner : null) },
      partnerOrder: {
        findFirst: async (args: Record<string, unknown>) => (
          lookups.push(args), opts.linkFound === false ? null : { id: "l1", codeFails, order: { id: "o1", code: "ZD-AAAA-BBBB", deliveryCode: opts.deliveryCode ?? null } }
        ),
        findUnique: async () => ({ codeFails }),
        update: async (args: Record<string, unknown>) => (writes.push(args), {}),
        updateMany: async (args: { where: { codeFails?: { lt?: number; gt?: number } } } & Record<string, unknown>) => {
          writes.push(args);
          const limit = args.where.codeFails;
          if (limit?.lt !== undefined) return codeFails < limit.lt ? (codeFails++, { count: 1 }) : { count: 0 };
          if (limit?.gt !== undefined) return codeFails > limit.gt ? (codeFails--, { count: 1 }) : { count: 0 };
          return { count: 1 };
        },
      },
      order: {
        findFirst: async () => ({ id: "o1" }),
        updateMany: async (args: Record<string, unknown>) => (writes.push(args), { count: opts.updateCount ?? 1 }),
      },
      driverAssignment: { updateMany: async () => ({ count: 0 }) },
    } as unknown as PrismaClient;
    const alerts: string[] = [];
    const notifier = { staff: async (_c: string, m: { title: string }) => void alerts.push(m.title), push: async () => {} };
    return { app: createApp(prisma, { frontendOrigin: "http://localhost", zedekaWhatsapp: "", notifier: notifier as never }), lookups, writes, alerts };
  };
  const auth = { Authorization: `Bearer ${key.token}` };

  it("refuse une clé absente ou inconnue", async () => {
    const { app } = appWith();
    await request(app).post("/api/partenaires/v1/courses/ZD-AAAA-BBBB/position").send({ latitude: 6.1, longitude: 1.2 }).expect(401);
    const other = newPartnerToken();
    expect(hashPartnerToken(other.token)).not.toBe(key.hash);
    await request(app).post("/api/partenaires/v1/courses/ZD-AAAA-BBBB/position").set({ Authorization: `Bearer ${other.token}` }).send({ latitude: 6.1, longitude: 1.2 }).expect(401);
  });

  it("n'accepte pas une course déjà rendue par le partenaire", async () => {
    const { app, lookups } = appWith({ linkFound: false });
    await request(app).post("/api/partenaires/v1/courses/ZD-AAAA-BBBB/accepter").set(auth).send({ courier: { name: "Kodjo A", phone: "+22890000000" } }).expect(404);
    expect(lookups[0]).toMatchObject({ where: { partnerId: "p1", direction: "OFFER", releasedAt: null } });
  });

  it("ne touche plus une course réattribuée à un livreur Zedeka ni rendue", async () => {
    const { app, lookups } = appWith();
    await request(app).post("/api/partenaires/v1/courses/ZD-AAAA-BBBB/position").set(auth).send({ latitude: 6.1, longitude: 1.2 }).expect(200);
    expect(lookups[0]).toMatchObject({ where: { takenAt: { not: null }, releasedAt: null, order: { driverId: null } } });
  });

  it("marque la course rendue quand le livreur du partenaire échoue", async () => {
    const { app, writes } = appWith();
    await request(app).post("/api/partenaires/v1/courses/ZD-AAAA-BBBB/statut").set(auth).send({ status: "failed", reason: "panne" }).expect(200);
    const release = writes.find((w) => (w.data as Record<string, unknown>)?.takenAt === null) as { data: Record<string, unknown> };
    expect(release.data.releasedAt).toBeInstanceOf(Date);
  });

  it("exige le code de remise pour « livré » quand la course en a un (audit du 15 décembre 2026)", async () => {
    const url = "/api/partenaires/v1/courses/ZD-AAAA-BBBB/statut";
    const { app, writes } = appWith({ deliveryCode: "4821" });
    await request(app).post(url).set(auth).send({ status: "delivered" }).expect(400);
    await request(app).post(url).set(auth).send({ status: "delivered", code: "0000" }).expect(400);
    expect(writes.some((w) => JSON.stringify(w).includes('"codeFails"'))).toBe(true);
    expect(writes.some((w) => (w.data as Record<string, unknown>)?.status === "DELIVERED")).toBe(false);
    await request(app).post(url).set(auth).send({ status: "delivered", code: "4821" }).expect(200);
    expect(writes.some((w) => (w.data as Record<string, unknown>)?.status === "DELIVERED")).toBe(true);
  });

  it("5 codes faux : clôture bloquée et équipe prévenue", async () => {
    const url = "/api/partenaires/v1/courses/ZD-AAAA-BBBB/statut";
    const last = appWith({ deliveryCode: "4821", codeFails: 4 });
    await request(last.app).post(url).set(auth).send({ status: "delivered", code: "1111" }).expect(423);
    expect(last.alerts[0]).toMatch(/codes faux/);
    const locked = appWith({ deliveryCode: "4821", codeFails: 5 });
    await request(locked.app).post(url).set(auth).send({ status: "delivered", code: "4821" }).expect(423);
  });

  it("ne récupère un repas qu'une fois prêt", async () => {
    const { app, writes } = appWith({ updateCount: 0 });
    await request(app).post("/api/partenaires/v1/courses/ZD-AAAA-BBBB/statut").set(auth).send({ status: "picked_up" }).expect(409);
    expect(writes[0]).toMatchObject({ where: { id: "o1", driverId: null, OR: [{ type: "PARCEL" }, { status: "READY" }] } });
  });
});

// Reversements des partenaires (Finances) : argent encaissé par leurs livreurs, puis marqué « versé ».
describe("API partenaires : reversements dans Finances", () => {
  const STRONG = { adminPassword: "un-mot-de-passe-solide", adminSecret: "a".repeat(64) };
  const link = (id: string, total: number, remittedAt: Date | null) => ({
    id,
    courierName: "Kodjo A",
    remittedAt,
    remittedBy: remittedAt ? "Rachade" : null,
    partner: { name: "Asigame Live" },
    order: { id: `o-${id}`, code: `ZD-${id}`, deliveredAt: new Date(), deliveryFee: 1000, extraFee: 0, paymentMethod: "CASH", paymentStatus: "UNPAID", total, companyId: null },
  });
  const appWith = () => {
    const writes: Record<string, unknown>[] = [];
    const prisma = {
      partnerOrder: {
        findMany: async ({ where }: { where: { remittedAt: unknown } }) => (where.remittedAt === null ? [link("a", 6000, null), link("b", 2500, null)] : [link("c", 3000, new Date())]),
        updateMany: async (args: Record<string, unknown>) => (writes.push(args), { count: 1 }),
      },
    } as unknown as PrismaClient;
    return { app: createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", ...STRONG }), writes };
  };

  it("liste l'argent à reverser et marque une course « versé »", async () => {
    const { app, writes } = appWith();
    const login = await request(app).post("/api/admin/login").send({ password: STRONG.adminPassword }).expect(200);
    const auth = { Authorization: `Bearer ${login.body.token}` };
    const list = await request(app).get("/api/admin/finance/partner-remittances").set(auth).expect(200);
    expect(list.body.totalDue).toBe(8500);
    expect(list.body.done[0].remittedBy).toBe("Rachade");
    await request(app).post("/api/admin/finance/partner-remittances/a").set(auth).send({ paid: true }).expect(200);
    expect(writes[0]).toMatchObject({ where: { id: "a", direction: "OFFER", releasedAt: null, order: { status: "DELIVERED", driverId: null } } });
    expect((writes[0].data as { remittedAt: unknown }).remittedAt).toBeInstanceOf(Date);
  });

  it("refuse sans connexion admin", async () => {
    await request(appWith().app).get("/api/admin/finance/partner-remittances").expect(401);
  });
});
