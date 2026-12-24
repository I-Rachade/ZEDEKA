import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken, readToken, RENEWED_SESSION_MAX_MS, renewToken } from "./auth.js";
import { realDb } from "./testing/realDb.js";

// Session d'un restaurant : 12 h, prolongée tant que l'écran reste ouvert. Le 19 déc. 2026, une tablette connectée à
// 19 h a perdu sa session à 7 h pile et a continué d'interroger l'API trois heures, refusée à chaque fois, sans sonner.
const SECRET = "s".repeat(64);
const HOUR = 3_600_000;

describe("prolongation d'un jeton", () => {
  const t0 = Date.UTC(2026, 11, 18, 19);
  const token = issueToken(SECRET, t0, "restaurant", "r1", undefined, "m1");

  it("rien avant la moitié de la durée, puis 12 h de plus avec le même compte", () => {
    expect(renewToken(token, SECRET, t0 + 5 * HOUR)).toBeNull();
    const now = t0 + 7 * HOUR;
    const fresh = renewToken(token, SECRET, now)!;
    expect(readToken(fresh, SECRET, now)).toEqual({ r: "restaurant", s: "r1", m: "m1", e: now + 12 * HOUR, l: t0 });
  });

  it("refuse un jeton expiré ou modifié", () => {
    expect(renewToken(token, SECRET, t0 + 13 * HOUR)).toBeNull();
    expect(renewToken(`${token}x`, SECRET, t0 + 7 * HOUR)).toBeNull();
    expect(renewToken("", SECRET, t0)).toBeNull();
  });

  it("s'arrête 30 jours après la connexion, même prolongé sans cesse", () => {
    let current = token;
    let now = t0;
    while (readToken(current, SECRET, now)) {
      current = renewToken(current, SECRET, now) ?? current;
      now += HOUR;
    }
    expect(now - t0).toBeLessThanOrEqual(RENEWED_SESSION_MAX_MS + HOUR);
    expect(now - t0).toBeGreaterThan(RENEWED_SESSION_MAX_MS - HOUR);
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

  it("donne un jeton neuf seulement quand il est temps", async () => {
    expect((await pulse(aged(1)).expect(200)).headers["x-session-token"]).toBeUndefined();
    const fresh = (await pulse(aged(8)).expect(200)).headers["x-session-token"];
    await pulse(fresh).expect(200);
    const refused = await pulse(aged(13)).expect(401);
    expect(refused.headers["x-session-token"]).toBeUndefined();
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
