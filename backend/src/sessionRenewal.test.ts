import { createHmac } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken, OWNER_SESSION_MAX_MS, readToken, RENEWED_SESSION_MAX_MS, renewToken, sessionEndsAt } from "./auth.js";
import { realDb } from "./testing/realDb.js";

// Session d'un restaurant : 12 h, prolongée tant que l'écran reste ouvert. Le 19 déc. 2026, une tablette connectée à
// 19 h a perdu sa session à 7 h pile et a continué d'interroger l'API trois heures, refusée à chaque fois, sans sonner.
const SECRET = "s".repeat(64);
const HOUR = 3_600_000;
const sign = (claims: object) => {
  // Jeton signé à la main (champs choisis par le test), comme issueToken.
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
};

// Prolonge sans cesse (un pouls par heure) et renvoie la durée de vie totale de la session.
function lifetime(token: string, t0: number) {
  let current = token;
  let now = t0;
  while (readToken(current, SECRET, now)) {
    current = renewToken(current, SECRET, now) ?? current;
    now += HOUR;
  }
  return now - t0;
}

describe("prolongation d'un jeton", () => {
  const t0 = Date.UTC(2026, 11, 18, 19);
  const member = issueToken(SECRET, t0, "restaurant", "r1", undefined, "m1");
  const owner = issueToken(SECRET, t0, "restaurant", "r1");

  it("rien avant la moitié de la durée, puis 12 h de plus avec le même compte", () => {
    expect(renewToken(member, SECRET, t0 + 5 * HOUR)).toBeNull();
    const now = t0 + 7 * HOUR;
    const fresh = renewToken(member, SECRET, now)!;
    expect(readToken(fresh, SECRET, now)).toEqual({ r: "restaurant", s: "r1", m: "m1", e: now + 12 * HOUR, l: t0 });
    expect(readToken(renewToken(owner, SECRET, now)!, SECRET, now)).toEqual({ r: "restaurant", s: "r1", e: now + 12 * HOUR, l: t0 });
  });

  it("refuse un jeton expiré ou modifié", () => {
    expect(renewToken(member, SECRET, t0 + 13 * HOUR)).toBeNull();
    expect(renewToken(`${member}x`, SECRET, t0 + 7 * HOUR)).toBeNull();
    expect(renewToken("", SECRET, t0)).toBeNull();
  });

  it("ne prolonge que les jetons de restaurant, sans recopier de champ inconnu", () => {
    for (const r of ["admin", "customer", "driver"] as const) expect(renewToken(issueToken(SECRET, t0, r, "x"), SECRET, t0 + 7 * HOUR)).toBeNull();
    const odd = sign({ r: "restaurant", s: "r1", e: t0 + 12 * HOUR, extra: "admin" });
    const fresh = renewToken(odd, SECRET, t0 + 7 * HOUR)!;
    expect(readToken(fresh, SECRET, t0 + 7 * HOUR)).toEqual({ r: "restaurant", s: "r1", e: t0 + 19 * HOUR, l: t0 });
  });

  it("équipe : s'arrête 30 jours après la connexion, même prolongée sans cesse", () => {
    const life = lifetime(member, t0);
    expect(life).toBeLessThanOrEqual(RENEWED_SESSION_MAX_MS + HOUR);
    expect(life).toBeGreaterThan(RENEWED_SESSION_MAX_MS - HOUR);
    expect(sessionEndsAt(member, SECRET, t0)).toBe(t0 + RENEWED_SESSION_MAX_MS);
  });

  it("gérant : 7 jours au plus", () => {
    const life = lifetime(owner, t0);
    expect(life).toBeLessThanOrEqual(OWNER_SESSION_MAX_MS + HOUR);
    expect(life).toBeGreaterThan(OWNER_SESSION_MAX_MS - HOUR);
    expect(sessionEndsAt(owner, SECRET, t0)).toBe(t0 + OWNER_SESSION_MAX_MS);
    // L'heure de fin ne bouge pas avec les prolongations.
    expect(sessionEndsAt(renewToken(owner, SECRET, t0 + 7 * HOUR)!, SECRET, t0 + 7 * HOUR)).toBe(t0 + OWNER_SESSION_MAX_MS);
    expect(sessionEndsAt(issueToken(SECRET, t0, "customer", "c1"), SECRET, t0)).toBeNull();
  });
});

describe("espace restaurant", () => {
  let prisma: PrismaClient;
  let app: ReturnType<typeof createApp>;
  beforeAll(async () => {
    prisma = await realDb();
    await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000000", address: "Bè", zoneId: "z1", ownerEmail: "gerant@ama.tg", openingHours: "[]" } });
    app = createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });
  });
  const pulse = (token: string) => request(app).get("/api/restaurant/pulse").set("Authorization", `Bearer ${token}`);
  const aged = (hours: number) => issueToken(SECRET, Date.now() - hours * HOUR, "restaurant", "r1");

  it("donne un jeton neuf seulement quand il est temps, et l'heure de fin de session", async () => {
    const young = await pulse(aged(1)).expect(200);
    expect(young.headers["x-session-token"]).toBeUndefined();
    const ends = Number(young.headers["x-session-ends"]);
    expect(Math.abs(ends - (Date.now() - HOUR + OWNER_SESSION_MAX_MS))).toBeLessThan(60_000);
    const fresh = (await pulse(aged(8)).expect(200)).headers["x-session-token"];
    await pulse(fresh).expect(200);
    const refused = await pulse(aged(13)).expect(401);
    expect(refused.headers["x-session-token"]).toBeUndefined();
    expect(refused.headers["x-session-ends"]).toBeUndefined();
  });

  it("donne les commandes en attente par leur identifiant", async () => {
    const base = { restaurantId: "r1", zoneId: "z1", paymentMethod: "CASH" as const, customerName: "Afi", customerPhone: "+22891000000", address: "Bè", subtotal: 1000, deliveryFee: 0, total: 1000 };
    await prisma.order.create({ data: { ...base, id: "o-wait", code: "ZD-W1", status: "PENDING" } });
    await prisma.order.create({ data: { ...base, id: "o-cook", code: "ZD-W2", status: "PREPARING" } });
    const body = (await pulse(aged(1)).expect(200)).body;
    expect(body.pending).toEqual(["o-wait"]);
    expect(body.counts).toMatchObject({ PENDING: 1, PREPARING: 1 });
  });

  it("« se déconnecter partout » ferme aussi une session prolongée après coup", async () => {
    const old = aged(8);
    const fresh = (await pulse(old).expect(200)).headers["x-session-token"];
    // Demandée une heure avant la prolongation, mais après la connexion.
    await prisma.restaurant.update({ where: { id: "r1" }, data: { sessionsValidFrom: new Date(Date.now() - HOUR) } });
    await pulse(old).expect(401);
    await pulse(fresh).expect(401);
  });
});
