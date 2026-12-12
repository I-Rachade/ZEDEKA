import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { adminLiveRouter } from "./adminLive.js";
import { staffMay } from "../team.js";

// Intéressés des lives : listés pour Zedeka, qui les contacte un à un et le note.
describe("intéressés des lives TikTok", () => {
  function setup() {
    const comments: Record<string, unknown>[] = [
      { sessionId: "s1", buyer: "yawa", nickname: "Yawa", text: "je veux la robe", intent: "BUY", phone: null, action: "INTERESTED", contactedAt: null, contactedBy: null },
      { sessionId: "s1", buyer: "kofi", nickname: "Kofi", text: "c'est combien ?", intent: "QUESTION", phone: null, action: null, contactedAt: null, contactedBy: null },
      { sessionId: "s1", buyer: "afi", nickname: "Afi", text: "je prends 91234567", intent: "BUY", phone: "+22891234567", action: "CART", contactedAt: null, contactedBy: null },
    ];
    const carts: Record<string, unknown>[] = [
      { id: "c1", sessionId: "s1", code: "ZK4821", buyer: "afi", buyerPhone: "+22891234567", amount: 12000, status: "OPEN", invitedAt: null, inviteError: null, contactedAt: null, contactedBy: null },
      { id: "c2", sessionId: "s1", code: "ZK5307", buyer: "ama", buyerPhone: null, amount: 7000, status: "OPEN", invitedAt: null, inviteError: null, contactedAt: null, contactedBy: null },
    ];
    const prisma = {
      liveSession: { findMany: async () => [{ id: "s1", tiktokHandle: "boutique_demo", startedAt: new Date(), status: "OPEN", restaurant: null, merchant: { shopName: "Boutique Démo" } }] },
      liveComment: {
        findMany: async () => comments,
        updateMany: async ({ where, data }: { where: { sessionId: string; buyer: string }; data: Record<string, unknown> }) => {
          const hit = comments.filter((c) => c.sessionId === where.sessionId && c.buyer === where.buyer);
          hit.forEach((c) => Object.assign(c, data));
          return { count: hit.length };
        },
      },
      liveCart: {
        findMany: async () => carts,
        updateMany: async ({ where, data }: { where: { sessionId: string; buyer: string }; data: Record<string, unknown> }) => {
          const hit = carts.filter((c) => c.sessionId === where.sessionId && c.buyer === where.buyer);
          hit.forEach((c) => Object.assign(c, data));
          return { count: hit.length };
        },
      },
    } as unknown as PrismaClient;
    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.staff = { id: "m1", name: "Koffi", role: "DISPATCHER" };
      next();
    });
    app.use(adminLiveRouter(prisma));
    return { app, comments, carts };
  }

  it("liste les paniers sans numéro, ceux dont le message n'est pas parti et les intéressés sans panier", async () => {
    const { app } = setup();
    const r = await request(app).get("/live-leads");
    expect(r.body[0]).toMatchObject({ shop: "Boutique Démo", tiktokHandle: "boutique_demo", live: true });
    expect(r.body[0].leads.map((l: { buyer: string }) => l.buyer)).toEqual(["yawa", "kofi"]);
    expect(r.body[0].toCall.map((c: { code: string }) => c.code)).toEqual(["ZK4821"]);
    expect(r.body[0].toMessage.map((c: { code: string }) => c.code)).toEqual(["ZK5307"]);
  });

  it("noter un intéressé contacté, puis l'annuler", async () => {
    const { app, comments, carts } = setup();
    expect((await request(app).post("/live-leads/contacted").send({ sessionId: "s1", buyer: "yawa" })).status).toBe(201);
    expect(comments[0]).toMatchObject({ contactedBy: "Koffi" });
    const r = await request(app).get("/live-leads");
    expect(r.body[0].leads[0]).toMatchObject({ buyer: "yawa", contactedBy: "Koffi" });
    await request(app).post("/live-leads/contacted").send({ sessionId: "s1", buyer: "yawa", done: false });
    expect(comments[0].contactedAt).toBeNull();
    expect((await request(app).post("/live-leads/contacted").send({ sessionId: "s1", buyer: "personne" })).status).toBe(404);
    // Panier saisi à la main (sans commentaire) : noté sur le panier.
    await request(app).post("/live-leads/contacted").send({ sessionId: "s1", buyer: "ama" });
    expect(carts[1]).toMatchObject({ contactedBy: "Koffi" });
  });

  it("la répartition y a accès", () => {
    expect(staffMay("DISPATCHER", "GET", "/live-leads")).toBe(true);
    expect(staffMay("DISPATCHER", "POST", "/live-leads/contacted")).toBe(true);
  });
});
