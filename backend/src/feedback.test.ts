import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { isFeedbackToken, newFeedbackToken, summarize } from "./feedback.js";
import { isKioskToken } from "./kiosk.js";
import { restaurantRoleMay } from "./restaurantTeam.js";

// Tablette d'avis à la sortie du restaurant.
const TOKEN = "aAbCdEfGh12345678";

function db(active = true, feedbackEnabled = true) {
  const saved: Record<string, unknown>[] = [];
  const restaurant = { id: "r1", name: "Chez Ama", logoUrl: null, active, feedbackEnabled, feedbackToken: TOKEN };
  const prisma = {
    restaurant: { findUnique: async ({ where }: { where: { feedbackToken?: string } }) => (where.feedbackToken === TOKEN ? restaurant : null) },
    restaurantFeedback: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        saved.push(data);
        return data;
      },
    },
  } as unknown as PrismaClient;
  return { app: createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "" }), saved };
}

const notes = { taste: 5, speed: 4, welcome: 5, cleanliness: 3 };

describe("tablette d'avis", () => {
  it("lien long et aléatoire, distinct d'un lien de borne", () => {
    const t = newFeedbackToken();
    expect(isFeedbackToken(t)).toBe(true);
    expect(isKioskToken(t)).toBe(false);
    expect(isFeedbackToken("kAbCdEfGh12345678")).toBe(false);
  });

  it("la caissière ne voit pas les avis", () => {
    expect(restaurantRoleMay("CASHIER", "GET", "/feedback")).toBe(false);
    expect(restaurantRoleMay("MANAGER", "GET", "/feedback")).toBe(true);
  });

  it("moyennes à une décimale, vides sans avis", () => {
    expect(summarize([])).toEqual({ count: 0, overall: null, taste: null, speed: null, welcome: null, cleanliness: null });
    expect(summarize([notes, { taste: 4, speed: 4, welcome: 4, cleanliness: 4 }])).toEqual({ count: 2, overall: 4.1, taste: 4.5, speed: 4, welcome: 4.5, cleanliness: 3.5 });
  });

  it("la tablette affiche le restaurant et enregistre l'avis", async () => {
    const { app, saved } = db();
    const info = await request(app).get(`/api/avis/${TOKEN}`).expect(200);
    expect(info.body).toEqual({ restaurant: { name: "Chez Ama", logoUrl: null } });
    await request(app).post(`/api/avis/${TOKEN}`).send({ ...notes, comment: "Très bon attiéké", name: "" }).expect(201);
    expect(saved[0]).toEqual({ restaurantId: "r1", ...notes, comment: "Très bon attiéké", name: null });
  });

  it("refuse une note hors de 1 à 5, une tablette arrêtée ou un restaurant masqué", async () => {
    const { app, saved } = db();
    await request(app).post(`/api/avis/${TOKEN}`).send({ ...notes, taste: 6 }).expect(400);
    await request(app).post(`/api/avis/${TOKEN}`).send({ ...notes, speed: 0 }).expect(400);
    await request(app).post("/api/avis/aZZZZZZZZZZZZZZZZ").send(notes).expect(404);
    expect(saved).toHaveLength(0);
    await request(db(false).app).get(`/api/avis/${TOKEN}`).expect(404);
    // Module éteint par l'équipe : la tablette ne s'ouvre plus et n'enregistre rien.
    await request(db(true, false).app).get(`/api/avis/${TOKEN}`).expect(404);
    await request(db(true, false).app).post(`/api/avis/${TOKEN}`).send(notes).expect(404);
  });
});
