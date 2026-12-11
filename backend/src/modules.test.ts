import type { PrismaClient } from "@prisma/client";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { requireModule } from "./modules.js";

// Modules en option allumés par l'équipe : la route répond 403 tant que le module est éteint.
function app(flags: Record<string, boolean>) {
  const prisma = { restaurant: { findUnique: async () => flags } } as unknown as PrismaClient;
  const a = express();
  a.use("/reservations", requireModule(prisma, () => "r1", "reservationsEnabled"), (_req, res) => void res.json({ ok: true }));
  return a;
}

describe("modules en option", () => {
  it("éteint par défaut : 403 avec un message clair", async () => {
    const res = await request(app({ reservationsEnabled: false })).get("/reservations").expect(403);
    expect(res.body).toMatchObject({ module: "reservationsEnabled" });
    expect(res.body.error).toMatch(/équipe Zedeka/);
  });

  it("allumé par l'équipe : la route répond", async () => {
    await request(app({ reservationsEnabled: true })).get("/reservations").expect(200);
  });
});
