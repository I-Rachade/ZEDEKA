import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { staffMay } from "../team.js";
import { realDb } from "../testing/realDb.js";
import { walletOf } from "../wallet.js";
import { adminWalletsRouter } from "./adminWallets.js";

// Page « Portefeuilles » (PORTEFEUILLE.md §12) : qui peut corriger, geler, dégeler.
let prisma: PrismaClient;
let walletId: string;
const app = (role: string) => {
  const a = express();
  a.use(express.json());
  a.use((_req, res, next) => {
    res.locals.staff = { id: "s1", name: `Équipe ${role}`, role };
    next();
  });
  a.use(adminWalletsRouter(prisma, { notifier: { staff: async () => {} } as never }));
  return a;
};

beforeEach(async () => {
  prisma = await realDb();
  await prisma.customer.create({ data: { id: "c1", phone: "+22890112233", name: "Ama" } });
  walletId = (await walletOf(prisma, "CUSTOMER", "c1")).id;
});

describe("contrôles de l'équipe", () => {
  it("correction : directeur seul, motif, plafond, une seule fois par clé", async () => {
    const body = { amount: 2000, note: "Geste commercial", idempotencyKey: "cle-unique-1" };
    await request(app("DEPUTY")).post(`/wallets/${walletId}/adjust`).send(body).expect(403);
    await request(app("DIRECTOR")).post(`/wallets/${walletId}/adjust`).send({ ...body, note: "ok" }).expect(400);
    await request(app("DIRECTOR")).post(`/wallets/${walletId}/adjust`).send({ ...body, amount: 60000 }).expect(400);
    await request(app("DIRECTOR")).post(`/wallets/${walletId}/adjust`).send(body).expect(201);
    await request(app("DIRECTOR")).post(`/wallets/${walletId}/adjust`).send(body).expect(201);
    expect((await walletOf(prisma, "CUSTOMER", "c1")).balance).toBe(2000);
  });

  it("geler : adjoint oui ; dégeler : directeur seul", async () => {
    await request(app("DEPUTY")).post(`/wallets/${walletId}/freeze`).send({ reason: "Fraude possible" }).expect(201);
    expect((await walletOf(prisma, "CUSTOMER", "c1")).frozenAt).not.toBeNull();
    await request(app("DEPUTY")).post(`/wallets/${walletId}/unfreeze`).send({ reason: "Vérifié" }).expect(403);
    await request(app("DIRECTOR")).post(`/wallets/${walletId}/unfreeze`).send({ reason: "Vérifié ok" }).expect(201);
    expect((await walletOf(prisma, "CUSTOMER", "c1")).frozenAt).toBeNull();
  });

  it("comptable : lecture seule ; managerin et dispatcheur : rien", () => {
    expect(staffMay("ACCOUNTANT", "GET", "/wallets")).toBe(true);
    expect(staffMay("ACCOUNTANT", "POST", `/wallets/${walletId}/adjust`)).toBe(false);
    expect(staffMay("MANAGER", "GET", "/wallets")).toBe(false);
    expect(staffMay("DISPATCHER", "GET", "/wallets")).toBe(false);
  });
});
