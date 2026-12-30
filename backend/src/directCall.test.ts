import type { PrismaClient } from "@prisma/client";
import express, { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { directCallLog, lineOf, mountDirectCallRoutes, parseParty, teamCallLog, type Viewer } from "./directCall.js";
import type { Notifier, PushPayload } from "./notify.js";
import { CALL_BURST, RING_MS } from "./voiceCall.js";

type Row = Record<string, unknown> & { id: string };
const OFFER = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n";
const ANSWER = "v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\n";

// Base en mémoire : deux salariés (d1 en service, d2 en service, d3 hors service), un indépendant (f1), un restaurant,
// une boutique et un marchand ; deux membres de l'équipe (m1 dispatcheur, m2 comptable).
function setup() {
  let now = Date.UTC(2026, 11, 28, 18, 0, 0);
  const drivers: Row[] = [
    { id: "d1", name: "Koffi Mensah", phone: "+22890112233", active: true, status: "APPROVED", online: true, employment: "STAFF" },
    { id: "d2", name: "Yao Agbeko", phone: "+22890445566", active: true, status: "APPROVED", online: true, employment: "STAFF" },
    { id: "d3", name: "Kodjo Amouzou", phone: "+22890778899", active: true, status: "APPROVED", online: false, employment: "STAFF" },
    { id: "f1", name: "Ama Dzidzo", phone: "+22891000000", active: true, status: "APPROVED", online: true, employment: "FREELANCE" },
  ];
  const restaurants: Row[] = [
    { id: "r1", name: "Akif Fast Food", kind: "RESTAURANT" },
    { id: "s1", name: "Boutique Elila", kind: "SHOP" },
  ];
  const merchants: Row[] = [{ id: "mc1", shopName: "Mode Lomé", active: true, customerId: "c9" }];
  const members: Row[] = [
    { id: "m1", name: "Emefa", role: "DISPATCHER", active: true },
    { id: "m2", name: "Taou", role: "ACCOUNTANT", active: true },
  ];
  const subs: Row[] = [
    { id: "p1", role: "admin", subject: "m1" },
    { id: "p2", role: "admin", subject: "m2" },
    { id: "p3", role: "admin", subject: "admin" },
  ];
  // Équipe du restaurant r1 : une manageuse, deux caissières, un serveur ; un serveur d'un autre restaurant (x1).
  const staff: Row[] = [
    { id: "st-man", name: "Afi Manageuse", role: "MANAGER", active: true, restaurantId: "r1" },
    { id: "st-c1", name: "Dela Caisse", role: "CASHIER", active: true, restaurantId: "r1" },
    { id: "st-c2", name: "Esi Caisse", role: "CASHIER", active: true, restaurantId: "r1" },
    { id: "st-w1", name: "Kossi Serveur", role: "WAITER", active: true, restaurantId: "r1" },
    { id: "st-x1", name: "Autre Resto", role: "WAITER", active: true, restaurantId: "s1" },
  ];
  const calls: Row[] = [];
  const memberPushes: { role: string; subject: string; member: string }[] = [];
  const pushes: { role: string; subject: string; payload: PushPayload }[] = [];
  const published: string[][] = [];
  let n = 0;
  const match = (c: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "createdAt") return (c.createdAt as Date) >= (v as { gte: Date }).gte;
      return (c[k] ?? null) === v;
    });
  const byId = (rows: Row[]) => async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null;
  const newest = (rows: Row[]) => [...rows].sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
  const prisma = {
    driver: {
      findUnique: byId(drivers),
      findMany: async ({ where }: { where: { id: { not: string } } }) => drivers.filter((d) => d.employment === "STAFF" && d.id !== where.id.not),
    },
    restaurant: { findUnique: byId(restaurants) },
    restaurantStaff: {
      findUnique: byId(staff),
      findMany: async ({ where }: { where: { restaurantId: string; role?: string; active?: boolean } }) =>
        staff.filter((m) => m.restaurantId === where.restaurantId && (!where.role || m.role === where.role) && (where.active === undefined || m.active === where.active)),
    },
    merchant: { findUnique: byId(merchants) },
    teamMember: {
      findMany: async ({ where }: { where: { id: { in: string[] }; role?: { in: string[] } } }) =>
        members.filter((m) => where.id.in.includes(m.id) && (!where.role || where.role.in.includes(m.role as string))),
    },
    pushSubscription: { findMany: async ({ where }: { where: { role: string } }) => subs.filter((s) => s.role === where.role) },
    directCall: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => newest(calls.filter((c) => match(c, where)))[0] ?? null,
      findMany: async ({ where }: { where?: { OR?: Record<string, string>[]; NOT?: { callerParty: { startsWith: string } }[]; callerParty?: { in: string[] }; calleeParty?: { in: string[] } } } = {}) =>
        newest(
          calls.filter(
            (c) =>
              (!where?.OR?.length || where.OR.some((w) => Object.entries(w).every(([k, v]) => c[k] === v))) &&
              !where?.NOT?.some((n) => String(c.callerParty).startsWith(n.callerParty.startsWith)) &&
              (!where?.callerParty || where.callerParty.in.includes(c.callerParty as string)) &&
              (!where?.calleeParty || where.calleeParty.in.includes(c.calleeParty as string)),
          ),
        ),
      count: async ({ where }: { where: Record<string, unknown> }) => calls.filter((c) => match(c, where)).length,
      create: async ({ data }: { data: Row }) => {
        const row = { id: `call${++n}`, status: "RINGING", endReason: null, answer: null, answeredBy: null, answeredAt: null, endedAt: null, ...data };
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
    pushMember: async (role, subject, member) => {
      memberPushes.push({ role, subject, member });
      return 1;
    },
    staff: async () => 0,
    sms: async () => {},
  };
  const config = { publish: (c: string[]) => published.push(c) };
  const clock = () => now;
  const app = express();
  app.use(express.json());
  const mount = (path: string, viewer: (req: express.Request) => Viewer, viewers?: (req: express.Request) => Viewer[]) => {
    const r = Router();
    r.use((req, res, next) => {
      res.locals.viewer = viewer(req);
      res.locals.viewers = viewers?.(req);
      next();
    });
    mountDirectCallRoutes(r, prisma, notifier, config, (res) => res.locals.viewer as Viewer, { clock, viewersOf: viewers ? (res) => res.locals.viewers as Viewer[] : undefined });
    app.use(path, r);
  };
  mount("/team", (req) => ({ party: { kind: "TEAM" }, user: req.get("x-user") ?? "m1" }));
  mount("/driver", (req) => ({ party: { kind: "DRIVER", id: req.get("x-user") ?? "d1" }, user: req.get("x-user") ?? "d1" }));
  mount("/restaurant", (req) => ({ party: { kind: "RESTAURANT", id: "r1" }, user: req.get("x-user") ?? "owner" }));
  mount("/merchant", () => ({ party: { kind: "MERCHANT", id: "mc1" }, user: "mc1" }));
  // Espace restaurant avec ses lignes, comme src/routes/restaurantPanel.ts (x-user : « owner » ou l'id du membre).
  mount(
    "/resto",
    (req) => ({ party: { kind: "RESTAURANT", id: "r1" }, user: req.get("x-user") || "owner" }),
    (req) => {
      const user = req.get("x-user") || "owner";
      const m = staff.find((x) => x.id === user);
      const own: Viewer = m ? { party: { kind: "STAFF", id: m.id }, user } : { party: { kind: "OWNER", id: "r1" }, user };
      const desk: Viewer[] = m?.role === "CASHIER" ? [{ party: { kind: "DESK", id: "r1" }, user }] : [];
      return [own, ...desk, { party: { kind: "RESTAURANT", id: "r1" }, user }];
    },
  );
  const as = (app_: string, user?: string) => ({
    get: (path: string) => request(app).get(`/${app_}/calls${path}`).set("x-user", user ?? ""),
    post: (path: string, body: object = {}) => request(app).post(`/${app_}/calls${path}`).set("x-user", user ?? "").send(body),
  });
  return { prisma, notifier, calls, pushes, memberPushes, published, drivers, as, tick: (ms: number) => (now += ms) };
}

const enc = encodeURIComponent;

describe("appel direct dans l'appli", () => {
  it("lit les parties et range la ligne dans le même ordre des deux côtés", () => {
    expect(parseParty("team")).toEqual({ kind: "TEAM" });
    expect(parseParty("driver:d1")).toEqual({ kind: "DRIVER", id: "d1" });
    expect(parseParty("customer:c1")).toBeNull();
    expect(parseParty("driver:../x")).toBeNull();
    expect(lineOf({ kind: "TEAM" }, { kind: "DRIVER", id: "d1" })).toBe(lineOf({ kind: "DRIVER", id: "d1" }, { kind: "TEAM" }));
  });

  it("l'équipe appelle un livreur : il sonne, décroche, le membre reçoit la réponse", async () => {
    const t = setup();
    const started = await t.as("team", "m1").post(`/with/${enc("driver:f1")}`, { offer: OFFER });
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ mine: true, status: "RINGING", offer: null });
    expect(t.pushes.at(-1)).toMatchObject({ role: "driver", subject: "f1", payload: { alarm: true, title: "Équipe Zedeka vous appelle", url: "/livreur/appels?avec=team" } });
    expect(t.published.at(-1)).toEqual(["admin", "driver:f1"]);

    const banner = await t.as("driver", "f1").get("/incoming");
    expect(banner.body).toMatchObject({ callId: started.body.id, kind: "direct", name: "Équipe Zedeka", url: "/livreur/appels?avec=team" });

    const ringing = await t.as("driver", "f1").get("/with/team");
    expect(ringing.body).toMatchObject({ peer: { name: "Équipe Zedeka" }, call: { mine: false, status: "RINGING", offer: OFFER } });
    const answered = await t.as("driver", "f1").post(`/with/team/${started.body.id}/answer`, { answer: ANSWER });
    expect(answered.body).toMatchObject({ status: "ACTIVE" });
    const caller = await t.as("team", "m1").get(`/with/${enc("driver:f1")}`);
    expect(caller.body.call).toMatchObject({ status: "ACTIVE", answer: ANSWER });

    const ended = await t.as("team", "m1").post(`/with/${enc("driver:f1")}/${started.body.id}/end`);
    expect(ended.body).toMatchObject({ status: "ENDED", endReason: "HANGUP" });
    // Fin d'appel : les descriptions (adresses IP) sont effacées.
    expect(t.calls[0]).toMatchObject({ offer: "", answer: null });
  });

  it("ne donne aucun numéro de téléphone", async () => {
    const t = setup();
    await t.as("team", "m1").post(`/with/${enc("driver:d2")}`, { offer: OFFER });
    const seen = JSON.stringify([(await t.as("driver", "d2").get("/with/team")).body, (await t.as("driver", "d2").get("/incoming")).body, (await t.as("driver", "d1").get("/contacts")).body]);
    expect(seen).not.toContain("+228");
  });

  it("les livreurs salariés s'appellent entre eux, seulement quand le collègue est en service", async () => {
    const t = setup();
    const contacts = await t.as("driver", "d1").get("/contacts");
    expect(contacts.body.map((c: { key: string }) => c.key)).toEqual(["team", "driver:d2", "driver:d3"]);
    const ok = await t.as("driver", "d1").post(`/with/${enc("driver:d2")}`, { offer: OFFER });
    expect(ok.status).toBe(200);
    expect(t.pushes.at(-1)).toMatchObject({ role: "driver", subject: "d2", payload: { title: "Koffi Mensah vous appelle", url: "/livreur/appels?avec=driver%3Ad1" } });
    const off = await t.as("driver", "d1").post(`/with/${enc("driver:d3")}`, { offer: OFFER });
    expect(off.status).toBe(409);
    expect(off.body.error).toBe("Kodjo n'est pas en service");
  });

  it("un indépendant n'appelle pas les autres livreurs, mais appelle l'équipe", async () => {
    const t = setup();
    expect((await t.as("driver", "f1").get("/contacts")).body.map((c: { key: string }) => c.key)).toEqual(["team"]);
    const toColleague = await t.as("driver", "f1").post(`/with/${enc("driver:d1")}`, { offer: OFFER });
    expect(toColleague.status).toBe(409);
    const fromStaff = await t.as("driver", "d1").post(`/with/${enc("driver:f1")}`, { offer: OFFER });
    expect(fromStaff.status).toBe(409);
    expect((await t.as("driver", "f1").post("/with/team", { offer: OFFER })).status).toBe(200);
  });

  it("restaurants, boutiques et marchands n'appellent que l'équipe", async () => {
    const t = setup();
    expect((await t.as("restaurant").post(`/with/${enc("driver:d1")}`, { offer: OFFER })).status).toBe(409);
    expect((await t.as("merchant").post(`/with/${enc("restaurant:r1")}`, { offer: OFFER })).status).toBe(409);
    expect((await t.as("restaurant").get("/with/team")).body).toMatchObject({ open: true, peer: { name: "Équipe Zedeka" } });
    expect((await t.as("team").get(`/with/${enc("restaurant:s1")}`)).body.peer).toMatchObject({ name: "Boutique Elila", detail: "Boutique" });
    // L'équipe n'appelle pas l'équipe.
    expect((await t.as("team").post("/with/team", { offer: OFFER })).status).toBe(409);
  });

  it("l'équipe appelle un marchand : la notification va à son compte", async () => {
    const t = setup();
    await t.as("team", "m1").post(`/with/${enc("merchant:mc1")}`, { offer: OFFER });
    expect(t.pushes.at(-1)).toMatchObject({ role: "customer", subject: "c9", payload: { url: "/marchand/appels?avec=team" } });
  });

  it("« Appeler Zedeka » sonne chez les rôles qui décrochent ; le premier qui décroche prend l'appel", async () => {
    const t = setup();
    const started = await t.as("restaurant", "cashier1").post("/with/team", { offer: OFFER });
    expect(started.status).toBe(200);
    // Le dispatcheur et le compte du directeur, pas la comptable.
    expect(t.pushes.map((p) => p.subject).sort()).toEqual(["admin", "m1"]);
    expect(t.pushes[0].payload).toMatchObject({ title: "Akif Fast Food vous appelle", url: "/admin/appels?avec=restaurant%3Ar1" });

    // Un membre refuse : ça sonne encore pour les autres.
    const declined = await t.as("team", "admin").post(`/with/${enc("restaurant:r1")}/${started.body.id}/end`, { reason: "DECLINED" });
    expect(declined.body).toMatchObject({ status: "ENDED", endReason: "DECLINED" });
    expect(t.calls[0].status).toBe("RINGING");

    expect(t.pushes[0].payload).toMatchObject({ call: "ring", tag: "direct-restaurant:r1" });
    const answered = await t.as("team", "m1").post(`/with/${enc("restaurant:r1")}/${started.body.id}/answer`, { answer: ANSWER });
    expect(answered.status).toBe(200);
    // Les autres téléphones de l'équipe arrêtent de sonner.
    await new Promise((r) => setTimeout(r, 0));
    expect(t.pushes.filter((p) => p.payload.call === "end").map((p) => p.subject).sort()).toEqual(["admin", "m1"]);
    expect(t.pushes.at(-1)!.payload).toMatchObject({ title: "Appel de Akif Fast Food pris par un collègue", tag: "direct-restaurant:r1" });
    // Un autre membre ne le voit plus, et ne peut pas le reprendre.
    expect((await t.as("team", "admin").get(`/with/${enc("restaurant:r1")}`)).body.call).toBeNull();
    expect((await t.as("team", "admin").post(`/with/${enc("restaurant:r1")}/${started.body.id}/answer`, { answer: ANSWER })).status).toBe(404);
    // La caissière qui a appelé reçoit la réponse ; le gérant du même restaurant, non.
    expect((await t.as("restaurant", "cashier1").get("/with/team")).body.call).toMatchObject({ mine: true, status: "ACTIVE", answer: ANSWER });
    expect((await t.as("restaurant", "owner").get("/with/team")).body.call).toBeNull();

  });

  it("le restaurant appelé sonne sur tous ses comptes ; le gérant décroche", async () => {
    const t = setup();
    const started = await t.as("team", "m1").post(`/with/${enc("restaurant:r1")}`, { offer: OFFER });
    expect(t.pushes.at(-1)).toMatchObject({ role: "restaurant", subject: "r1" });
    expect((await t.as("restaurant", "cashier1").get("/incoming")).body).toMatchObject({ callId: started.body.id, url: "/restaurant/appels?avec=team" });
    expect((await t.as("restaurant", "owner").post(`/with/team/${started.body.id}/answer`, { answer: ANSWER })).status).toBe(200);
    expect((await t.as("restaurant", "cashier1").get("/with/team")).body.call).toBeNull();
  });

  it("deux membres ne lancent pas deux appels vers la même personne", async () => {
    const t = setup();
    await t.as("team", "m1").post(`/with/${enc("driver:d1")}`, { offer: OFFER });
    const second = await t.as("team", "admin").post(`/with/${enc("driver:d1")}`, { offer: OFFER });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("Un appel est déjà en cours avec cette personne");
  });

  it("appel croisé : on répond à l'appel déjà en cours", async () => {
    const t = setup();
    await t.as("driver", "d2").post(`/with/${enc("driver:d1")}`, { offer: OFFER });
    const back = await t.as("driver", "d1").post(`/with/${enc("driver:d2")}`, { offer: OFFER });
    expect(back.status).toBe(409);
    expect(back.body.error).toBe("Cette personne vous appelle déjà : répondez à son appel");
  });

  it("sonnerie sans réponse : appel manqué, plus de bandeau", async () => {
    const t = setup();
    await t.as("team", "m1").post(`/with/${enc("driver:d1")}`, { offer: OFFER });
    t.tick(RING_MS);
    expect((await t.as("driver", "d1").get("/incoming")).body).toBeNull();
    expect((await t.as("team", "m1").get(`/with/${enc("driver:d1")}`)).body.call).toMatchObject({ status: "ENDED", endReason: "MISSED" });
  });

  it("freine les appels en rafale", async () => {
    const t = setup();
    for (let i = 0; i < CALL_BURST; i++) {
      const r = await t.as("driver", "d1").post("/with/team", { offer: OFFER });
      expect(r.status).toBe(200);
    }
    expect((await t.as("driver", "d1").post("/with/team", { offer: OFFER })).status).toBe(429);
  });

  it("refuse une personne inconnue et une offre vide", async () => {
    const t = setup();
    expect((await t.as("team").post(`/with/${enc("driver:zz")}`, { offer: OFFER })).status).toBe(409);
    expect((await t.as("team").post(`/with/${enc("customer:c1")}`, { offer: OFFER })).status).toBe(404);
    expect((await t.as("team").post(`/with/${enc("driver:d1")}`, {})).status).toBe(400);
  });
});

describe("journal des appels directs", () => {
  it("donne qui, vers qui, quel membre et la durée, sans la voix ni les descriptions", async () => {
    const t = setup();
    const started = await t.as("driver", "d1").post("/with/team", { offer: OFFER });
    await t.as("team", "m1").post(`/with/${enc("driver:d1")}/${started.body.id}/answer`, { answer: ANSWER });
    t.tick(90_000);
    await t.as("driver", "d1").post(`/with/team/${started.body.id}/end`);
    const log = await directCallLog(t.prisma, t.notifier);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ from: { key: "driver:d1", name: "Koffi Mensah", member: null }, to: { key: "team", name: "Équipe Zedeka", member: "Emefa" }, status: "ENDED", endReason: "HANGUP", seconds: 90 });
    expect(JSON.stringify(log)).not.toContain("v=0");
    expect(await directCallLog(t.prisma, t.notifier, 100, "driver:d2")).toHaveLength(0);
    const recent = await t.as("driver", "d1").get("/recent");
    expect(recent.body).toEqual([expect.objectContaining({ peer: { key: "team", name: "Équipe Zedeka" }, outgoing: true, seconds: 90, endReason: "HANGUP" })]);
  });
});

describe("appels entre équipiers d'un restaurant", () => {
  it("le serveur appelle la manageuse : seul son compte sonne, puis elle décroche", async () => {
    const t = setup();
    const contacts = await t.as("resto", "st-w1").get("/contacts");
    expect(contacts.body.map((c: { key: string }) => c.key)).toEqual(["owner:r1", "desk:r1", "staff:st-man", "staff:st-c1", "staff:st-c2", "team"]);
    const started = await t.as("resto", "st-w1").post(`/with/${enc("staff:st-man")}`, { offer: OFFER });
    expect(started.status).toBe(200);
    expect(t.calls.at(-1)).toMatchObject({ line: "staff:st-man|staff:st-w1", callerParty: "staff:st-w1", calleeParty: "staff:st-man" });
    expect(t.memberPushes.at(-1)).toEqual({ role: "restaurant", subject: "r1", member: "st-man" });
    expect(t.published.at(-1)).toEqual(["restaurant:r1"]);
    const banner = await t.as("resto", "st-man").get("/incoming");
    expect(banner.body).toMatchObject({ callId: started.body.id, name: "Kossi Serveur", url: "/restaurant/appels?avec=staff%3Ast-w1" });
    // Les autres comptes du restaurant ne voient pas l'appel.
    expect((await t.as("resto", "st-c1").get("/incoming")).body).toBeNull();
    const answered = await t.as("resto", "st-man").post(`/with/${enc("staff:st-w1")}/${started.body.id}/answer`, { answer: ANSWER });
    expect(answered.body).toMatchObject({ status: "ACTIVE" });
  });

  it("la manageuse appelle un serveur : ses appareils à lui sonnent", async () => {
    const t = setup();
    await t.as("resto", "st-man").post(`/with/${enc("staff:st-w1")}`, { offer: OFFER });
    expect(t.pushes.at(-1)).toMatchObject({ role: "restaurant-waiter", subject: "st-w1", payload: { title: "Afi Manageuse vous appelle" } });
  });

  it("« la caisse » sonne chez toutes les caissières ; la première qui décroche prend l'appel", async () => {
    const t = setup();
    const started = await t.as("resto", "owner").post(`/with/${enc("desk:r1")}`, { offer: OFFER });
    expect(t.memberPushes.map((p) => p.member)).toEqual(["st-c1", "st-c2"]);
    expect((await t.as("resto", "st-c2").get("/incoming")).body).toMatchObject({ callId: started.body.id, name: "Gérant" });
    expect((await t.as("resto", "st-c1").post(`/with/${enc("owner:r1")}/${started.body.id}/answer`, { answer: ANSWER })).status).toBe(200);
    expect((await t.as("resto", "st-c2").get(`/with/${enc("owner:r1")}`)).body.call).toBeNull();
    const log = await teamCallLog(t.prisma, "r1");
    expect(log[0]).toMatchObject({ from: { name: "Gérant" }, to: { key: "desk:r1", name: "Caisse", member: "Dela Caisse" } });
    // Pas dans le journal de Zedeka.
    expect(await directCallLog(t.prisma, t.notifier)).toHaveLength(0);
  });

  it("reste à l'intérieur du restaurant", async () => {
    const t = setup();
    expect((await t.as("resto", "st-w1").post(`/with/${enc("staff:st-x1")}`, { offer: OFFER })).status).toBe(409);
    expect((await t.as("team", "m1").post(`/with/${enc("staff:st-w1")}`, { offer: OFFER })).status).toBe(409);
    expect((await t.as("driver", "d1").post(`/with/${enc("owner:r1")}`, { offer: OFFER })).status).toBe(409);
    // L'appel à Zedeka part toujours de la ligne du commerce.
    await t.as("resto", "st-w1").post("/with/team", { offer: OFFER });
    expect(t.calls.at(-1)).toMatchObject({ callerParty: "restaurant:r1", callerUser: "st-w1" });
  });
});
