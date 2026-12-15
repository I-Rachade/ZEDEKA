import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { costPerMessage, estimateCost, isOptOut, parseList, renderParams, renderText, runBroadcasts, variablesOf, type BroadcastRunner } from "./broadcasts.js";
import { staffMay } from "./team.js";

describe("envois groupés : outils", () => {
  it("lit une liste collée, un numéro par ligne avec un nom facultatif", () => {
    const { recipients, invalid } = parseList("90 12 34 56, Ama\n+228 70112233 Kofi\n\nbonjour\n00228 91 00 00 01");
    expect(recipients).toEqual([
      { phone: "+22890123456", name: "Ama" },
      { phone: "+22870112233", name: "Kofi" },
      { phone: "+22891000001", name: null },
    ]);
    expect(invalid).toEqual(["bonjour"]);
  });

  it("remplit les variables : texte fixe, ou nom du destinataire avec un secours", () => {
    const params = { nom: { kind: "name" as const, value: "cher client" }, offre: { kind: "fixed" as const, value: "dès 500 F" } };
    expect(renderParams(params, { name: "Ama Mensah" })).toEqual({ nom: "Ama Mensah", offre: "dès 500 F" });
    expect(renderParams(params, { name: null })).toEqual({ nom: "cher client", offre: "dès 500 F" });
    expect(renderText("Bonjour {{nom}}, livraison {{offre}}.", renderParams(params, { name: "Ama" }))).toBe("Bonjour Ama, livraison dès 500 F.");
    expect(variablesOf("{{a}} {{ b }} {{a}}")).toEqual(["a", "b"]);
  });

  it("reconnaît STOP et « Ne plus recevoir »", () => {
    expect(isOptOut("STOP")).toBe(true);
    expect(isOptOut("Ne plus recevoir")).toBe(true);
    expect(isOptOut("stop promotions")).toBe(true);
    expect(isOptOut("je veux un colis")).toBe(false);
  });

  it("estime le coût en FCFA selon la catégorie", () => {
    expect(costPerMessage("marketing")).toBeCloseTo(15.48, 1);
    expect(costPerMessage("utility")).toBeCloseTo(5.44, 1);
    expect(estimateCost("marketing", 100)).toBe(1548);
  });
});

type Rec = { id: string; broadcastId: string; phone: string; name: string | null; status: string; error?: string | null; sentAt?: Date | null };

function fakeDb(recs: Rec[], opts: { optOut?: string[]; sentToday?: number; status?: string; scheduledAt?: Date | null } = {}) {
  const broadcast = { id: "b1", status: opts.status ?? "APPROVED", templateSlug: "promo", language: "fr", params: JSON.stringify({ nom: { kind: "name", value: "client" } }), scheduledAt: opts.scheduledAt ?? null, approvedAt: new Date() };
  const match = (r: Rec, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === "object" && "in" in (v as object)) return ((v as { in: string[] }).in).includes(r[k as keyof Rec] as string);
      if (v && typeof v === "object" && "lt" in (v as object)) {
        const at = r[k as keyof Rec];
        return at instanceof Date && at < (v as { lt: Date }).lt;
      }
      return r[k as keyof Rec] === v;
    });
  const prisma = {
    whatsappBroadcast: {
      findMany: async () => {
        const now = Date.now();
        return ["APPROVED", "SENDING"].includes(broadcast.status) && (!broadcast.scheduledAt || broadcast.scheduledAt.getTime() <= now) ? [broadcast] : [];
      },
      update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(broadcast, data),
    },
    whatsappBroadcastRecipient: {
      count: async ({ where }: { where: Record<string, unknown> }) => (where.sentAt ? (opts.sentToday ?? 0) : recs.filter((r) => match(r, where)).length),
      findMany: async ({ where, take }: { where: Record<string, unknown>; take: number }) => recs.filter((r) => match(r, where)).slice(0, take),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Rec> }) => {
        const hit = recs.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Rec> }) => Object.assign(recs.find((r) => r.id === where.id)!, data),
    },
    whatsappOptOut: { findMany: async ({ where }: { where: { phone: { in: string[] } } }) => (opts.optOut ?? []).filter((p) => where.phone.in.includes(p)).map((phone) => ({ phone })) },
  } as unknown as PrismaClient;
  return { prisma, broadcast };
}

const recsOf = (n: number): Rec[] => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, broadcastId: "b1", phone: `+2289000000${i}`, name: i === 0 ? "Ama" : null, status: "PENDING" }));

describe("envois groupés : envoi par le cron", () => {
  it("envoie un envoi validé, saute les STOP, puis le marque envoyé", async () => {
    const recs = recsOf(3);
    const { prisma, broadcast } = fakeDb(recs, { optOut: ["+22890000001"] });
    const sent: [string, Record<string, string>][] = [];
    const runner: BroadcastRunner = { send: async (to, _s, _l, p) => void sent.push([to, p]), mode: "on", testNumbers: [], dailyLimit: 250 };
    expect(await runBroadcasts(prisma, runner)).toBe(2);
    expect(sent).toEqual([
      ["+22890000000", { nom: "Ama" }],
      ["+22890000002", { nom: "client" }],
    ]);
    expect(recs.map((r) => r.status)).toEqual(["SENT", "SKIPPED", "SENT"]);
    expect(broadcast.status).toBe("SENT");
  });

  it("ne dépasse pas la limite des 24 h", async () => {
    const recs = recsOf(5);
    const { prisma, broadcast } = fakeDb(recs, { sentToday: 248 });
    let n = 0;
    await runBroadcasts(prisma, { send: async () => void n++, mode: "on", testNumbers: [], dailyLimit: 250 });
    expect(n).toBe(2);
    expect(broadcast.status).toBe("SENDING");
  });

  it("n'envoie rien avant l'heure prévue, ni robot coupé, et en mode test seulement aux numéros d'essai", async () => {
    const later = fakeDb(recsOf(2), { scheduledAt: new Date(Date.now() + 3600_000) });
    let n = 0;
    const send = async () => void n++;
    await runBroadcasts(later.prisma, { send, mode: "on", testNumbers: [], dailyLimit: 250 });
    const off = fakeDb(recsOf(2));
    await runBroadcasts(off.prisma, { send, mode: "off", testNumbers: [], dailyLimit: 250 });
    expect(n).toBe(0);
    const recs = recsOf(2);
    const test = fakeDb(recs);
    await runBroadcasts(test.prisma, { send, mode: "test", testNumbers: ["+228 90 00 00 01"], dailyLimit: 250 });
    expect(n).toBe(1);
    expect(recs.map((r) => r.status)).toEqual(["SKIPPED", "SENT"]);
  });

  it("destinataire bloqué en cours d'envoi depuis 10 min : état inconnu, pas renvoyé, l'envoi se termine (audit du 15 décembre 2026)", async () => {
    const recs: Rec[] = [
      { id: "r0", broadcastId: "b1", phone: "+22890000000", name: null, status: "SENDING", sentAt: new Date(Date.now() - 11 * 60_000) },
      { id: "r1", broadcastId: "b1", phone: "+22890000001", name: null, status: "SENDING", sentAt: null },
      { id: "r2", broadcastId: "b1", phone: "+22890000002", name: null, status: "SENT", sentAt: new Date() },
    ];
    const { prisma, broadcast } = fakeDb(recs, { status: "SENDING" });
    let n = 0;
    await runBroadcasts(prisma, { send: async () => void n++, mode: "on", testNumbers: [], dailyLimit: 250 });
    expect(n).toBe(0);
    expect(recs.map((r) => r.status)).toEqual(["UNKNOWN", "UNKNOWN", "SENT"]);
    expect(broadcast.status).toBe("SENT");
    // Pris il y a moins de 10 minutes : encore en cours.
    const fresh: Rec[] = [{ id: "r0", broadcastId: "b1", phone: "+22890000000", name: null, status: "SENDING", sentAt: new Date() }];
    const again = fakeDb(fresh, { status: "SENDING" });
    await runBroadcasts(again.prisma, { send: async () => void n++, mode: "on", testNumbers: [], dailyLimit: 250 });
    expect(fresh[0].status).toBe("SENDING");
    expect(again.broadcast.status).toBe("SENDING");
  });

  it("garde une erreur Bird sur le destinataire, sans bloquer les autres", async () => {
    const recs = recsOf(2);
    const { prisma } = fakeDb(recs);
    await runBroadcasts(prisma, {
      send: async (to) => {
        if (to.endsWith("0")) throw new Error("Bird 422: template paused");
      },
      mode: "on",
      testNumbers: [],
      dailyLimit: 250,
    });
    expect(recs.map((r) => r.status)).toEqual(["FAILED", "SENT"]);
    expect(recs[0].error).toContain("template paused");
  });
});

describe("envois groupés : validation", () => {
  const STRONG = { adminPassword: "un-mot-de-passe-solide", adminSecret: "a".repeat(64) };

  it("la managerin prépare, seul le directeur valide", () => {
    expect(staffMay("MANAGER", "POST", "/broadcasts")).toBe(true);
    expect(staffMay("MANAGER", "POST", "/broadcasts/x/approve")).toBe(true); // refusé dans la route
    expect(staffMay("DISPATCHER", "GET", "/broadcasts")).toBe(false);
    expect(staffMay("HR", "GET", "/broadcasts")).toBe(false);
  });

  it("le directeur doit taper OK, et seul un brouillon se valide", async () => {
    const updates: unknown[] = [];
    const prisma = {
      teamMember: { findMany: async () => [] },
      whatsappBroadcast: {
        updateMany: async (args: unknown) => {
          updates.push(args);
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient;
    const app = createApp(prisma, {
      frontendOrigin: "",
      zedekaWhatsapp: "",
      ...STRONG,
      broadcasts: { send: async () => {}, mode: "on", testNumbers: [], dailyLimit: 250, templates: null },
    });
    const login = await request(app).post("/api/admin/login").send({ password: STRONG.adminPassword }).expect(200);
    const auth = { authorization: `Bearer ${login.body.token}` };
    await request(app).post("/api/admin/broadcasts/b1/approve").set(auth).send({ confirm: "oui" }).expect(400);
    expect(updates).toHaveLength(0);
    await request(app).post("/api/admin/broadcasts/b1/approve").set(auth).send({ confirm: "ok" }).expect(200);
    expect(updates[0]).toMatchObject({ where: { id: "b1", status: "DRAFT" }, data: { status: "APPROVED", approvedBy: "Directeur des opérations" } });
  });

  it("refuse l'essai vers un numéro qui n'est pas un numéro d'essai", async () => {
    const sent: string[] = [];
    const prisma = {
      teamMember: { findMany: async () => [] },
      whatsappBroadcast: { findUnique: async () => ({ id: "b1", templateSlug: "promo", language: "fr", params: "{}" }) },
    } as unknown as PrismaClient;
    const app = createApp(prisma, {
      frontendOrigin: "",
      zedekaWhatsapp: "",
      ...STRONG,
      broadcasts: { send: async (to) => void sent.push(to), mode: "on", testNumbers: ["+22878000001"], dailyLimit: 250, templates: null },
    });
    const login = await request(app).post("/api/admin/login").send({ password: STRONG.adminPassword }).expect(200);
    const auth = { authorization: `Bearer ${login.body.token}` };
    await request(app).post("/api/admin/broadcasts/b1/test").set(auth).send({ phone: "90123456" }).expect(400);
    await request(app).post("/api/admin/broadcasts/b1/test").set(auth).send({ phone: "78 00 00 01" }).expect(200);
    expect(sent).toEqual(["+22878000001"]);
  });
});

describe("envois groupés : liste des refus (audit du 15 décembre 2026)", () => {
  const appFor = async (role: string, rows: { phone: string; source: string }[]) => {
    const express = (await import("express")).default;
    const { adminBroadcastsRouter } = await import("./routes/adminBroadcasts.js");
    const prisma = {
      whatsappOptOut: {
        findUnique: async ({ where }: { where: { phone: string } }) => rows.find((r) => r.phone === where.phone) ?? null,
        deleteMany: async ({ where }: { where: { phone: string; source: { not: string } } }) => {
          const i = rows.findIndex((r) => r.phone === where.phone && r.source !== where.source.not);
          if (i >= 0) rows.splice(i, 1);
          return { count: i >= 0 ? 1 : 0 };
        },
      },
    } as unknown as PrismaClient;
    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.staff = { id: "m1", name: "Esi", role };
      next();
    });
    app.use(adminBroadcastsRouter(prisma, null));
    return app;
  };

  it("seul le directeur retire un numéro, et jamais un STOP écrit par la personne", async () => {
    const rows = [
      { phone: "+22890000001", source: "INBOUND" },
      { phone: "+22890000002", source: "UNKNOWN" },
    ];
    await request(await appFor("MANAGER", rows)).delete("/broadcasts/optouts/+22890000002").expect(403);
    const director = await appFor("DIRECTOR", rows);
    await request(director).delete("/broadcasts/optouts/+22890000001").expect(409);
    await request(director).delete("/broadcasts/optouts/+22890000002").expect(200);
    expect(rows.map((r) => r.phone)).toEqual(["+22890000001"]);
  });
});
