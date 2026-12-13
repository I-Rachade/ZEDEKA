import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { BOT_MARK, parseBirdEvent, signBird, verifyBird } from "./bird.js";
import { parseMapsLink } from "./mapsLink.js";
import { silentNotifier, type Notifier } from "./notify.js";
import { HUMAN_PAUSE_MS, keywordOf, NEW_SESSION, step, TEXTS, type BotSession, type Inbound, type Reply } from "./whatsappBot.js";

// Robot WhatsApp (Bird) : il prépare la demande et donne le prix de la grille, l'équipe confirme (décision du 11 déc. 2026).

const DAY = new Date("2026-12-11T12:00:00Z"); // midi à Lomé
const NIGHT = new Date("2026-12-12T02:00:00Z"); // 2 h à Lomé
const BE = { latitude: 6.1256, longitude: 1.2254 };
const TOKOIN = { latitude: 6.1494, longitude: 1.2166 };
const quote = async () => ({ km: 3.2, fee: 500 });
const text = (t: string): Inbound => ({ type: "text", text: t, point: parseMapsLink(t) });

async function run(messages: Inbound[], start: BotSession = NEW_SESSION, now = DAY) {
  let s = start;
  const all = [];
  for (const m of messages) {
    const r = await step(s, m, now, quote);
    s = r.session;
    all.push(r);
  }
  return all;
}

describe("conversation", () => {
  it("mot clé COLIS : départ, arrivée, détails, puis prix et passage à l'équipe", async () => {
    const r = await run([
      text("colis"),
      { type: "location", point: BE },
      text("https://maps.google.com/?q=6.1494,1.2166"),
      text("Ama 90 00 00 00, fragile"),
    ]);
    expect(r[0].session.keyword).toBe("COLIS");
    expect(r[0].session.step).toBe("PICKUP");
    expect(r[1].session.step).toBe("DROP");
    expect(r[2].session.drop).toEqual(TOKOIN);
    expect(r[2].session.step).toBe("PARCEL_DETAILS");
    const last = r[3];
    expect(last.replies[0].text).toContain("500 F");
    expect(last.replies[0].text).toContain("en espèces");
    expect(last.handoff?.reason).toBe("Commande à confirmer");
    expect(last.handoff?.summary).toContain("mot clé COLIS");
    expect(last.session.pausedUntil!.getTime()).toBe(DAY.getTime() + HUMAN_PAUSE_MS);
  });

  it("premier message sans mot clé : accueil avec boutons, puis course", async () => {
    const r = await run([text("Bonsoir"), { type: "choice", slug: "kind:RIDE", text: "Une course" }, { type: "location", point: BE }, { type: "location", point: TOKOIN }]);
    expect(r[0].replies[0]).toMatchObject({ text: TEXTS.welcome, buttons: TEXTS.kindButtons });
    expect(r[1].session.kind).toBe("RIDE");
    expect(r[3].handoff?.summary).toContain("Course Zed");
  });

  it("repas : le robot envoie vers l'appli, sans bouton « Un repas » ni alerte à l'équipe (13 déc. 2026)", async () => {
    const [welcome] = await run([text("bonjour")]);
    expect(welcome.replies[0].buttons?.map((b) => b.slug)).toEqual(["kind:PARCEL", "kind:RIDE"]);
    for (const word of ["REPAS AFFICHE", "repas", "MENU"]) {
      const [r] = await run([text(word)]);
      expect(r.replies.at(-1)!.text).toContain("zedeka.poinderecharge.com");
      expect(r.handoff).toBeNull();
      expect(r.session.step).toBe("DONE");
    }
    const [k] = await run([text("REPAS AFFICHE")]);
    expect(k.session.keyword).toBe("REPAS AFFICHE"); // le mot clé reste compté
  });

  it("note vocale ou demande d'un humain : main à l'équipe, puis silence", async () => {
    const [voice] = await run([{ type: "other", what: "audio" }]);
    expect(voice.handoff).not.toBeNull();
    const [after] = await run([text("allo ?")], voice.session);
    expect(after.replies).toEqual([]);
    const [human] = await run([text("je veux parler à un conseiller")]);
    expect(human.handoff?.reason).toBe("Le client demande un humain");
  });

  it("« la personne qui reçoit » dans les détails n'appelle pas un humain", async () => {
    const r = await run([text("COLIS"), { type: "location", point: BE }, { type: "location", point: TOKOIN }, text("La personne qui reçoit : Kossi")]);
    expect(r[3].handoff?.reason).toBe("Commande à confirmer");
  });

  it("position incomprise trois fois : main à l'équipe", async () => {
    const r = await run([text("COURSE"), text("Bè"), text("Bè Kpota"), text("vers le marché")]);
    expect(r[1].replies[0].text).toContain(TEXTS.positionNotUnderstood);
    expect(r[3].handoff?.reason).toContain("Position non comprise");
  });

  it("RESTO et LIVREUR : texte validé, puis l'équipe", async () => {
    const [resto] = await run([text("resto")]);
    expect(resto.replies[0].text).toBe(TEXTS.resto);
    expect(resto.handoff).not.toBeNull();
    const [livreur] = await run([text("Livreur")]);
    expect(livreur.replies[0].text).toContain("livreur/candidature");
  });

  it("la nuit : message d'absence une seule fois", async () => {
    const r = await run([text("COLIS"), text("allo")], NEW_SESSION, NIGHT);
    expect(r[0].replies).toEqual([{ text: TEXTS.absence }]);
    expect(r[1].replies).toEqual([]);
  });

  it("aucun texte ne parle de prix hors grille ni de l'ancien numéro", () => {
    const all = JSON.stringify(TEXTS);
    expect(all).not.toContain("71 57 35 47");
    expect(all).not.toMatch(/\/ ?km|par km|1 000 F par jour/);
  });

  it("mots clés : casse et accents ignorés", () => {
    expect(keywordOf("  repas   affiche ")).toBe("REPAS AFFICHE");
    expect(keywordOf("Colis")).toBe("COLIS");
    expect(keywordOf("colis svp")).toBeNull();
  });
});

describe("Bird", () => {
  const SECRET = "whsec_" + btoa("cle-secrete-de-test-zedeka");

  it("signature : bonne, fausse, trop ancienne", async () => {
    const ts = String(Math.floor(DAY.getTime() / 1000));
    const sig = await signBird(SECRET, "msg_1", ts, "{}");
    expect(await verifyBird(SECRET, { id: "msg_1", timestamp: ts, signature: `v1,${sig}` }, "{}", DAY.getTime())).toBe(true);
    expect(await verifyBird(SECRET, { id: "msg_1", timestamp: ts, signature: `v1,${sig}` }, "{ }", DAY.getTime())).toBe(false);
    expect(await verifyBird(SECRET, { id: "msg_1", timestamp: ts, signature: `v1,${sig}` }, "{}", DAY.getTime() + 600_000)).toBe(false);
  });

  it("lecture des événements : texte, position, bouton, réponse tapée dans l'appli", () => {
    const recv = (data: object) => parseBirdEvent({ type: "whatsapp.received", data: { direction: "inbound", from: { phone_number: "+22890000000" }, to: { phone_number: "+22878278744" }, ...data } }, parseMapsLink);
    expect(recv({ text: { body: "6.1256,1.2254" } })).toMatchObject({ kind: "inbound", message: { type: "text", point: BE } });
    expect(recv({ location: { latitude: 6.1256, longitude: 1.2254 } })).toMatchObject({ message: { type: "location", point: BE } });
    expect(recv({ interactive_reply: { type: "button", button: { slug: "kind:FOOD", text: "Un repas" } } })).toMatchObject({ message: { type: "choice", slug: "kind:FOOD" } });
    expect(recv({ audio: { id: "x" } })).toMatchObject({ message: { type: "other", what: "audio" } });
    const out = (data: object) => parseBirdEvent({ type: "whatsapp.sent", data: { direction: "outbound", from: { phone_number: "+22878278744" }, to: { phone_number: "+22890000000" }, ...data } }, parseMapsLink);
    expect(out({ origin: "business_app_echo" })).toEqual({ kind: "human", customer: "+22890000000" });
    expect(out({ metadata: { source: BOT_MARK } })).toEqual({ kind: "ignore" });
  });
});

describe("route /api/whatsapp/bird", () => {
  // Heure fixe (jeudi midi, Lomé) : hors horaires, le robot répond par le message d'absence et ces tests échouaient
  // la nuit et tôt le matin.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  const SECRET = "whsec_" + btoa("cle-secrete-route");
  function setup(mode: "off" | "test" | "on", testNumbers: string[] = []) {
    const sessions = new Map<string, Record<string, unknown>>();
    const events = new Set<string>();
    const sent: { to: string; reply: Reply }[] = [];
    const alerts: string[] = [];
    const prisma = {
      settings: { findFirst: async () => ({ id: 1 }) },
      whatsappBotEvent: {
        create: async ({ data }: { data: { id: string } }) => {
          if (events.has(data.id)) throw new Error("doublon");
          events.add(data.id);
          return data;
        },
      },
      whatsappBotSession: {
        findUnique: async ({ where }: { where: { phone: string } }) => sessions.get(where.phone) ?? null,
        upsert: async ({ where, update, create }: { where: { phone: string }; update: object; create: object }) => {
          const row = { ...(sessions.get(where.phone) ?? create), ...(sessions.has(where.phone) ? update : {}), updatedAt: new Date() };
          sessions.set(where.phone, row);
          return row;
        },
      },
    } as unknown as PrismaClient;
    const notifier: Notifier = { ...silentNotifier, staff: async (_c, p) => (alerts.push(p.title), 1) };
    const app = createApp(prisma, {
      frontendOrigin: "http://localhost",
      zedekaWhatsapp: "22878278744",
      notifier,
      whatsappBot: { webhookSecret: SECRET, mode, testNumbers, send: async (to, reply) => void sent.push({ to, reply }) },
    });
    let n = 0;
    const post = async (body: object, id = `msg_${++n}`) => {
      const raw = JSON.stringify(body);
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = await signBird(SECRET, id, ts, raw);
      return request(app).post("/api/whatsapp/bird").set({ "Content-Type": "application/json", "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }).send(raw);
    };
    return { post, sent, alerts, sessions, app };
  }
  const textEvent = (from: string, body: string) => ({ type: "whatsapp.received", timestamp: new Date().toISOString(), data: { direction: "inbound", from: { phone_number: from }, to: { phone_number: "+22878278744" }, text: { body } } });

  it("BIRD_BOT=off : rien n'est envoyé", async () => {
    const t = setup("off");
    expect((await t.post(textEvent("+22890000000", "COLIS"))).status).toBe(200);
    expect(t.sent).toEqual([]);
  });

  it("BIRD_BOT=test : seulement les numéros d'essai ; signature fausse refusée ; doublon ignoré", async () => {
    const t = setup("test", ["+228 90 11 22 33"]);
    await t.post(textEvent("+22890000000", "COLIS"));
    expect(t.sent).toEqual([]);
    await t.post(textEvent("+22890112233", "COLIS"), "dup");
    await t.post(textEvent("+22890112233", "COLIS"), "dup");
    expect(t.sent.length).toBe(2); // accueil + demande de départ, une seule fois
  });

  it("réponse tapée dans l'appli : le robot se tait pour ce client", async () => {
    const t = setup("on");
    await t.post({ type: "whatsapp.sent", data: { direction: "outbound", origin: "business_app_echo", from: { phone_number: "+22878278744" }, to: { phone_number: "+22890000000" } } });
    await t.post(textEvent("+22890000000", "COLIS"));
    expect(t.sent).toEqual([]);
  });

  it("signature fausse : 400, rien n'est envoyé", async () => {
    const t = setup("on");
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await request(t.app)
      .post("/api/whatsapp/bird")
      .set({ "Content-Type": "application/json", "webhook-id": "x", "webhook-timestamp": ts, "webhook-signature": "v1,AAAA" })
      .send(JSON.stringify(textEvent("+22890000000", "COLIS")));
    expect(res.status).toBe(400);
    expect(t.sent).toEqual([]);
  });

  it("commande complète : alerte à l'équipe", async () => {
    const t = setup("on");
    const from = "+22890000000";
    await t.post(textEvent(from, "COURSE"));
    await t.post(textEvent(from, "6.1256,1.2254"));
    await t.post(textEvent(from, "6.1494,1.2166"));
    expect(t.alerts).toEqual([`WhatsApp ${from} : Commande à confirmer`]);
    expect(t.sent.at(-1)!.reply.text).toMatch(/Prix de la livraison : 500 F/);
  });
});
