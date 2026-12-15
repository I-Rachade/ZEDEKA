import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { adminPaymentsRouter } from "../routes/adminPayments.js";
import type { PaymentProvider } from "./provider.js";

// Versement à un livreur (audit du 15 décembre 2026) : clé d'idempotence et contrôle des doublons sur 10 minutes.
function setup() {
  const transfers: Record<string, unknown>[] = [];
  const sent: number[] = [];
  const prisma = {
    driver: { findUnique: async () => ({ name: "Kodjo", phone: "+22890112233", employment: "FREELANCE", deletedAt: null }) },
    mobileTransfer: {
      findUnique: async ({ where }: { where: { idempotencyKey?: string; id?: string } }) =>
        transfers.find((t) => (where.idempotencyKey ? t.idempotencyKey === where.idempotencyKey : t.id === where.id)) ?? null,
      count: async ({ where }: { where: { driverId: string; amount: number; createdAt: { gte: Date } } }) =>
        transfers.filter((t) => t.driverId === where.driverId && t.amount === where.amount && t.status !== "FAILED" && (t.createdAt as Date) >= where.createdAt.gte).length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { status: "PENDING", ...data, id: `t${transfers.length + 1}`, createdAt: new Date() };
        transfers.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(transfers.find((t) => t.id === where.id)!, data),
    },
  } as unknown as PrismaClient;
  const provider = {
    name: "fedapay",
    live: false,
    transfer: async (i: { amount: number; onCreated?: (r: string) => Promise<void> }) => {
      sent.push(i.amount);
      await i.onCreated?.(`P${sent.length}`);
      return { providerRef: `P${sent.length}`, status: "PENDING" };
    },
  } as unknown as PaymentProvider;
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.locals.staff = { id: null, name: "Rachade", role: "DIRECTOR" };
    next();
  });
  app.use(adminPaymentsRouter(prisma, { notifier: { staff: async () => {} } as never, provider }));
  return { app, transfers, sent };
}

describe("versement à un livreur indépendant", () => {
  const body = { amount: 5000, note: "Gains de la semaine", idempotencyKey: "cle-ecran-0001" };

  it("même clé renvoyée : le versement n'est fait qu'une fois", async () => {
    const { app, sent } = setup();
    const first = await request(app).post("/finance/mobile/drivers/d1/transfer").send(body).expect(201);
    const again = await request(app).post("/finance/mobile/drivers/d1/transfer").send(body).expect(201);
    expect(again.body.id).toBe(first.body.id);
    expect(sent).toHaveLength(1);
  });

  it("même livreur, même montant en moins de 10 minutes : refusé sans confirmation", async () => {
    const { app, sent } = setup();
    await request(app).post("/finance/mobile/drivers/d1/transfer").send(body).expect(201);
    const dup = await request(app).post("/finance/mobile/drivers/d1/transfer").send({ ...body, idempotencyKey: "cle-ecran-0002" }).expect(409);
    expect(dup.body.error).toMatch(/confirmez/);
    await request(app).post("/finance/mobile/drivers/d1/transfer").send({ ...body, idempotencyKey: "cle-ecran-0002", confirm: true }).expect(201);
    expect(sent).toHaveLength(2);
  });
});
