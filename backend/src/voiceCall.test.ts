import type { PrismaClient } from "@prisma/client";
import express, { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Notifier, PushPayload } from "./notify.js";
import { newReceiptKey } from "./receipt.js";
import { CALL_BURST, MAX_CALL_MS, RING_MS, adminCalls, callNotice, cloudflareIce, customerAccountCallRoutes, customerCallRouter, driverCallRoutes, relayOnly, STUN_ONLY } from "./voiceCall.js";

type Row = Record<string, unknown> & { id: string };
const SECRET = "secret-de-test";
const OFFER = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n";
const ANSWER = "v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\n";

// Base en mémoire : une commande en cours, acceptée par d1, passée sans compte (clé de suivi).
function setup() {
  let now = Date.UTC(2026, 11, 25, 12, 0, 0);
  const receipt = newReceiptKey();
  const orders: Row[] = [{ id: "o1", code: "ZD-AB12", status: "PICKED_UP", driverId: "d1", customerId: null, customerName: "Afi Kossi", receiptKeyHash: receipt.hash, fulfillment: "DELIVERY", tableNumber: null }];
  const assignments: Row[] = [{ id: "a1", orderId: "o1", driverId: "d1", status: "ACCEPTED" }];
  const calls: Row[] = [];
  const rides: Row[] = [{ id: "r1", code: "ZR-77", status: "ACCEPTED", driverId: "d1", customerId: "c1" }];
  const pushes: { role: string; subject: string; payload: PushPayload }[] = [];
  const published: string[][] = [];
  let n = 0;
  const hasAccepted = (orderId: string, driverId: unknown) => assignments.some((a) => a.orderId === orderId && a.driverId === driverId && a.status === "ACCEPTED");
  const owner = (c: Row) => (orders.find((o) => o.id === c.orderId) ?? rides.find((r) => r.id === c.rideId))?.customerId;
  const match = (c: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "createdAt") return (c.createdAt as Date) >= (v as { gte: Date }).gte;
      if (k === "OR") return (v as { order?: { customerId: string }; ride?: { customerId: string } }[]).some((w) => owner(c) === (w.order ?? w.ride)!.customerId);
      return (c[k] ?? null) === v;
    });
  const prisma = {
    order: {
      findUnique: async ({ where }: { where: { code: string } }) => {
        const o = orders.find((x) => x.code === where.code);
        return o ? { ...o, driver: { name: "Koffi Mensah", phone: "+22890112233" } } : null;
      },
      findFirst: async ({ where }: { where: { id: string; assignments: { some: { driverId: string } } } }) =>
        orders.find((o) => o.id === where.id && hasAccepted(o.id, where.assignments.some.driverId)) ?? null,
    },
    driverAssignment: { count: async ({ where }: { where: { orderId: string; driverId: string } }) => (hasAccepted(where.orderId, where.driverId) ? 1 : 0) },
    driver: { findUnique: async () => ({ name: "Koffi Mensah" }) },
    zedRide: { findUnique: async ({ where }: { where: { id: string } }) => rides.find((r) => r.id === where.id) ?? null },
    voiceCall: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const row = [...calls].reverse().filter((c) => match(c, where)).sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime())[0];
        if (!row) return null;
        const order = orders.find((o) => o.id === row.orderId);
        const ride = rides.find((r) => r.id === row.rideId);
        return { ...row, order: order ? { id: order.id, code: order.code, customerName: order.customerName } : null, ride: ride ? { id: ride.id, code: ride.code } : null, driver: { name: "Koffi Mensah" } };
      },
      findMany: async ({ where }: { where: { orderId: string } }) => calls.filter((c) => c.orderId === where.orderId).map((c) => ({ ...c, driver: { name: "Koffi Mensah" } })),
      count: async ({ where }: { where: Record<string, unknown> }) => calls.filter((c) => match(c, where)).length,
      create: async ({ data }: { data: Row }) => {
        const row = { id: `call${++n}`, status: "RINGING", endReason: null, answer: null, answeredAt: null, endedAt: null, ...data };
        calls.push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = calls.filter((c) => match(c, where));
        for (const c of hit) Object.assign(c, data);
        return { count: hit.length };
      },
    },
  } as unknown as PrismaClient;
  const notifier: Notifier = {
    publicKey: "",
    push: async (role, subject, payload) => {
      pushes.push({ role, subject, payload });
      return 1;
    },
    staff: async () => 0,
    sms: async () => {},
  };
  const clock = () => now;
  const config = { publish: (c: string[]) => published.push(c) };
  const app = express();
  app.use(express.json({ limit: "100kb" }));
  app.use("/api", customerCallRouter(prisma, { ...config, secret: SECRET, notifier }, clock));
  const driverRouter = Router();
  driverRouter.use((req, res, next) => {
    res.locals.driverId = req.get("x-driver") ?? "d1";
    next();
  });
  driverCallRoutes(driverRouter, prisma, notifier, config, clock);
  app.use("/api/livreur", driverRouter);
  const accountRouter = Router();
  accountRouter.use((req, res, next) => {
    res.locals.customerId = req.get("x-customer") ?? "c1";
    next();
  });
  customerAccountCallRoutes(accountRouter, prisma, notifier, config, clock);
  app.use("/api/customer", accountRouter);
  const customer = (method: "get" | "post", path: string) => request(app)[method](`/api/chat/ZD-AB12${path}`).set("X-Receipt-Key", receipt.key);
  const driver = (method: "get" | "post", path: string, id = "d1") => request(app)[method](`/api/livreur/orders/o1${path}`).set("x-driver", id);
  return { app, prisma, rides, orders, assignments, calls, pushes, published, customer, driver, tick: (ms: number) => (now += ms) };
}

describe("appel dans l'appli client ↔ livreur", () => {
  it("le client appelle, le livreur reçoit l'offre, décroche, puis le client reçoit la réponse", async () => {
    const t = setup();
    const started = await t.customer("post", "/call").send({ offer: OFFER });
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ mine: true, status: "RINGING", offer: null });
    // Notification qui sonne au livreur et réveil des écrans.
    expect(t.pushes[0]).toMatchObject({ role: "driver", subject: "d1", payload: { alarm: true, url: "/livreur/course/o1?appel=1", call: "ring", tag: "call-o1" } });
    expect(t.pushes[0].payload.until).toBe(new Date(started.body.ringsUntil).getTime());
    expect(t.published.at(-1)).toEqual(["order:ZD-AB12", "driver:d1"]);

    const ringing = await t.driver("get", "/call");
    expect(ringing.body).toMatchObject({ open: true, call: { id: started.body.id, from: "CUSTOMER", mine: false, status: "RINGING", offer: OFFER } });

    const answered = await t.driver("post", `/call/${started.body.id}/answer`).send({ answer: ANSWER });
    expect(answered.body).toMatchObject({ status: "ACTIVE", answer: null });
    const caller = await t.customer("get", "/call");
    expect(caller.body.call).toMatchObject({ status: "ACTIVE", answer: ANSWER, offer: null });

    const ended = await t.driver("post", `/call/${started.body.id}/end`).send({});
    expect(ended.body).toMatchObject({ status: "ENDED", endReason: "HANGUP" });
    expect((await t.customer("get", "/call")).body.call).toMatchObject({ status: "ENDED", endReason: "HANGUP" });
  });

  it("ne donne aucun numéro de téléphone", async () => {
    const t = setup();
    await t.driver("post", "/call").send({ offer: OFFER });
    const seen = JSON.stringify((await t.customer("get", "/call")).body);
    expect(seen).not.toContain("+228");
    expect(seen).not.toContain("90112233");
  });

  it("sonnerie sans réponse : appel manqué après 45 s, puis plus montré après 2 min", async () => {
    const t = setup();
    const started = await t.driver("post", "/call").send({ offer: OFFER });
    t.tick(RING_MS);
    expect((await t.customer("get", "/call")).body.call).toMatchObject({ status: "ENDED", endReason: "MISSED", offer: null });
    expect((await t.customer("post", `/call/${started.body.id}/answer`).send({ answer: ANSWER })).status).toBe(409);
    t.tick(2 * 60_000 + 1);
    expect((await t.customer("get", "/call")).body.call).toBeNull();
  });

  it("refuser, annuler, et appel trop long coupé", async () => {
    const t = setup();
    const a = await t.customer("post", "/call").send({ offer: OFFER });
    expect((await t.driver("post", `/call/${a.body.id}/end`).send({ reason: "DECLINED" })).body.endReason).toBe("DECLINED");
    const b = await t.customer("post", "/call").send({ offer: OFFER });
    expect((await t.customer("post", `/call/${b.body.id}/end`).send({})).body.endReason).toBe("CANCELLED");
    // Le client a raccroché avant la réponse : le téléphone du livreur arrête de sonner.
    await new Promise((r) => setTimeout(r, 0));
    expect(t.pushes.at(-1)).toMatchObject({ role: "driver", subject: "d1", payload: { call: "end", tag: `call-o1`, title: "Appel manqué du client · ZD-AB12" } });
    const c = await t.customer("post", "/call").send({ offer: OFFER });
    await t.driver("post", `/call/${c.body.id}/answer`).send({ answer: ANSWER });
    t.tick(MAX_CALL_MS);
    expect((await t.driver("get", "/call")).body.call).toMatchObject({ status: "ENDED", endReason: "HANGUP" });
  });

  it("un seul appel à la fois : on répond à l'appel de l'autre au lieu d'en lancer un second", async () => {
    const t = setup();
    const a = await t.customer("post", "/call").send({ offer: OFFER });
    expect((await t.driver("post", "/call").send({ offer: OFFER })).status).toBe(409);
    await t.driver("post", `/call/${a.body.id}/answer`).send({ answer: ANSWER });
    expect((await t.customer("post", "/call").send({ offer: OFFER })).status).toBe(409);
    // Rappeler pendant sa propre sonnerie remplace l'appel précédent.
    const t2 = setup();
    const first = await t2.customer("post", "/call").send({ offer: OFFER });
    await t2.customer("post", "/call").send({ offer: OFFER });
    expect(t2.calls.find((c) => c.id === first.body.id)).toMatchObject({ status: "ENDED", endReason: "CANCELLED" });
  });

  it("fermé avant l'acceptation et après la livraison ; appel en rafale freiné", async () => {
    const t = setup();
    t.orders[0].status = "DELIVERED";
    expect((await t.customer("post", "/call").send({ offer: OFFER })).status).toBe(409);
    expect((await t.customer("get", "/call")).body.open).toBe(false);
    const t2 = setup();
    for (let i = 0; i < CALL_BURST; i++) expect((await t2.customer("post", "/call").send({ offer: OFFER })).status).toBe(200);
    expect((await t2.customer("post", "/call").send({ offer: OFFER })).status).toBe(429);
  });

  it("refuse un autre appareil, un autre livreur et une offre invalide", async () => {
    const t = setup();
    expect((await request(t.app).get("/api/chat/ZD-AB12/call")).status).toBe(404);
    expect((await t.driver("get", "/call", "d2")).status).toBe(404);
    expect((await t.customer("post", "/call").send({ offer: "x" })).status).toBe(400);
    expect((await t.customer("post", "/call").send({ offer: "a".repeat(20_001) })).status).toBe(400);
  });

  it("course passée à un autre livreur : l'ancien ne peut plus appeler", async () => {
    const t = setup();
    t.assignments.push({ id: "a2", orderId: "o1", driverId: "d2", status: "ACCEPTED" });
    t.orders[0].driverId = "d2";
    expect((await t.driver("post", "/call", "d1").send({ offer: OFFER })).status).toBe(409);
    expect((await t.driver("get", "/call", "d1")).body.open).toBe(false);
  });

  it("notification du client : prénom du livreur, lien du suivi", () => {
    expect(callNotice({ id: "o1", code: "ZD-AB12" }, "DRIVER", "Koffi")).toMatchObject({ title: "Koffi vous appelle · ZD-AB12", url: "/commande/ZD-AB12?appel=1", alarm: true });
  });

  it("relais TURN : serveurs de Cloudflare, STUN seul en cas d'échec", async () => {
    const servers = [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" }];
    let asked = "";
    const ok = cloudflareIce("key1", "tok", (async (url: string, init: RequestInit) => {
      asked = `${url} ${(init.headers as Record<string, string>).Authorization}`;
      return new Response(JSON.stringify({ iceServers: servers }));
    }) as unknown as typeof fetch);
    expect(await ok()).toEqual(servers);
    expect(relayOnly(servers)).toBe(true);
    expect(relayOnly(STUN_ONLY)).toBe(false);
    expect(asked).toBe("https://rtc.live.cloudflare.com/v1/turn/keys/key1/credentials/generate-ice-servers Bearer tok");
    const ko = cloudflareIce("key1", "tok", (async () => new Response("non", { status: 401 })) as unknown as typeof fetch);
    expect(await ko()).toEqual(STUN_ONLY);
  });

  it("course Zed : le conducteur appelle, le client décroche depuis son compte", async () => {
    const t = setup();
    const started = await request(t.app).post("/api/livreur/zed/rides/r1/call").send({ offer: OFFER });
    expect(started.status).toBe(200);
    expect(t.pushes.at(-1)).toMatchObject({ role: "customer", subject: "c1", payload: { url: "/app/zed?appel=1", alarm: true } });
    expect(t.published.at(-1)).toEqual(["customer:c1", "driver:d1"]);
    const seen = await request(t.app).get("/api/customer/zed/r1/call");
    expect(seen.body).toMatchObject({ open: true, call: { status: "RINGING", offer: OFFER } });
    await request(t.app).post(`/api/customer/zed/r1/call/${started.body.id}/answer`).send({ answer: ANSWER });
    expect((await request(t.app).get("/api/livreur/zed/rides/r1/call")).body.call).toMatchObject({ status: "ACTIVE", answer: ANSWER });
    // Un autre client ne voit rien ; course terminée : plus d'appel.
    expect((await request(t.app).get("/api/customer/zed/r1/call").set("x-customer", "c2")).status).toBe(404);
    t.rides[0].status = "COMPLETED";
    expect((await request(t.app).post("/api/customer/zed/r1/call").send({ offer: OFFER })).status).toBe(409);
  });

  it("bandeau d'appel entrant : le livreur et le client connecté voient l'appel qui sonne, puis plus rien", async () => {
    const t = setup();
    await t.customer("post", "/call").send({ offer: OFFER });
    t.orders[0].customerId = "c1";
    const forDriver = await request(t.app).get("/api/livreur/calls/incoming");
    expect(forDriver.body).toMatchObject({ kind: "order", code: "ZD-AB12", name: "Afi", url: "/livreur/course/o1?appel=1" });
    expect((await request(t.app).get("/api/livreur/calls/incoming").set("x-driver", "d2")).body).toBeNull();
    expect((await request(t.app).get("/api/customer/calls/incoming")).body).toBeNull();
    const back = await request(t.app).post("/api/livreur/zed/rides/r1/call").send({ offer: OFFER });
    expect((await request(t.app).get("/api/customer/calls/incoming")).body).toMatchObject({ callId: back.body.id, kind: "ride", name: "Koffi", url: "/app/zed?appel=1" });
    t.tick(RING_MS);
    expect((await request(t.app).get("/api/customer/calls/incoming")).body).toBeNull();
  });

  it("journal de l'admin : qui a appelé, durée, fin, sans les descriptions de session", async () => {
    const t = setup();
    const a = await t.customer("post", "/call").send({ offer: OFFER });
    await t.driver("post", `/call/${a.body.id}/answer`).send({ answer: ANSWER });
    t.tick(65_000);
    await t.driver("post", `/call/${a.body.id}/end`).send({});
    const b = await t.driver("post", "/call").send({ offer: OFFER });
    await t.customer("post", `/call/${b.body.id}/end`).send({ reason: "DECLINED" });
    const log = await adminCalls(t.prisma, "o1");
    expect(log).toMatchObject([
      { from: "CUSTOMER", seconds: 65, endReason: "HANGUP" },
      { from: "DRIVER", seconds: null, endReason: "DECLINED" },
    ]);
    expect(JSON.stringify(log)).not.toContain("v=0");
    // Appels terminés : descriptions de session (adresses IP) effacées en base.
    expect(t.calls.every((c) => c.offer === "" && c.answer === null)).toBe(true);
  });
});
