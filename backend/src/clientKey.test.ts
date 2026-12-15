import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { newReceiptKey } from "./receipt.js";
import { freshRetry } from "./routes/public.js";

// Envoi différé (hors ligne) : la même clé ne crée pas une seconde commande.
const parcel = {
  acceptTerms: true,
  customerName: "Ama Koffi",
  customerPhone: "90 11 22 33",
  paymentMethod: "CASH",
  pickupAddress: "Bè Kpota, près du marché",
  address: "Agoè Assiyéyé, maison jaune",
  recipientName: "Koffi Mensah",
  recipientPhone: "91 00 00 00",
  parcelCategoryId: "cat",
  weightKg: 3,
  // Clé tirée par l'appli (lib/outbox.ts newClientKey : k_ + 36 caractères), impossible à deviner.
  clientKey: "k_0123456789abcdef0123456789abcdef0123",
};

function fakeDb(existing: { customerId: string | null; createdAt?: Date; receiptKeyHash?: string | null } | null) {
  const updates: unknown[] = [];
  const prisma = {
    order: {
      findUnique: async ({ where }: { where: { clientKey?: string } }) =>
        existing && where.clientKey === parcel.clientKey ? { id: "o1", code: "ZD-AAAA-BBBB", total: 1900, tableNumber: null, customerId: existing.customerId, receiptKeyHash: existing.receiptKeyHash ?? "x", createdAt: existing.createdAt ?? new Date() } : null,
      update: async (args: unknown) => (updates.push(args), {}),
    },
    parcelCategory: { findFirst: async () => null },
    settings: { findUnique: async () => null, findFirst: async () => null, upsert: async () => ({}), create: async () => ({ id: 1 }) },
  } as unknown as PrismaClient;
  return { prisma, updates };
}

describe("clé anti-doublon", () => {
  it("renvoie le colis déjà créé, avec une nouvelle clé de reçu sans compte", async () => {
    const { prisma, updates } = fakeDb({ customerId: null });
    const res = await request(createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "" })).post("/api/parcels").send(parcel).expect(200);
    expect(res.body).toMatchObject({ code: "ZD-AAAA-BBBB", total: 1900, duplicate: true });
    expect(res.body.receiptKey).toEqual(expect.any(String));
    expect(updates).toHaveLength(1);
  });
  it("refuse une clé mal formée", async () => {
    const { prisma } = fakeDb(null);
    await request(createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "" })).post("/api/parcels").send({ ...parcel, clientKey: "court" }).expect(400);
  });
  it("sans commande existante, continue la création normale", async () => {
    const { prisma } = fakeDb(null);
    // Catégorie inconnue dans ce faux : la création s'arrête là, preuve qu'on est passé après la clé.
    const res = await request(createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "" })).post("/api/parcels").send(parcel);
    expect(res.body.error).toBe("Catégorie de colis inconnue");
  });
});

describe("clé anti-doublon : pas de prise du suivi d'un autre (audit du 15 décembre 2026)", () => {
  function db(key: string, o: { customerId?: string | null; receiptKeyHash?: string | null; createdAt?: Date }) {
    const updates: unknown[] = [];
    const prisma = {
      order: {
        findUnique: async ({ where }: { where: { clientKey?: string } }) =>
          where.clientKey === key ? { id: "o1", code: "ZD-AAAA-BBBB", total: 1900, tableNumber: null, kioskNumber: null, customerId: o.customerId ?? null, receiptKeyHash: o.receiptKeyHash ?? "x", createdAt: o.createdAt ?? new Date() } : null,
        update: async (args: unknown) => (updates.push(args), {}),
      },
      settings: { findUnique: async () => null, findFirst: async () => null, upsert: async () => ({}), create: async () => ({ id: 1 }) },
    } as unknown as PrismaClient;
    return { app: createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "" }), updates };
  }

  it("clé courte (ancienne clé du robot, « wa » + numéro + heure) : le code seul, la clé du reçu reste celle du client", async () => {
    const key = "wa22890112233m4x1abcd";
    const { app, updates } = db(key, {});
    const res = await request(app).post("/api/parcels").send({ ...parcel, clientKey: key }).expect(200);
    expect(res.body).toMatchObject({ code: "ZD-AAAA-BBBB", duplicate: true, receiptKey: null });
    expect(updates).toHaveLength(0);
  });

  it("clé longue mais commande de plus de 24 h : le code seul", async () => {
    const { app, updates } = db(parcel.clientKey, { createdAt: new Date(Date.now() - 25 * 60 * 60_000) });
    const res = await request(app).post("/api/parcels").send(parcel).expect(200);
    expect(res.body.receiptKey).toBeNull();
    expect(updates).toHaveLength(0);
  });

  it("le téléphone a déjà la clé du reçu : elle est renvoyée telle quelle, sans en créer une autre", async () => {
    const { key, hash } = newReceiptKey();
    const { app, updates } = db("wa-court-0000000", { receiptKeyHash: hash });
    const res = await request(app).post("/api/parcels").set("x-receipt-key", key).send({ ...parcel, clientKey: "wa-court-0000000" }).expect(200);
    expect(res.body.receiptKey).toBe(key);
    expect(updates).toHaveLength(0);
  });

  it("commande d'un compte : jamais de clé de reçu", async () => {
    const { app, updates } = db(parcel.clientKey, { customerId: "c1" });
    const res = await request(app).post("/api/parcels").send(parcel).expect(200);
    expect(res.body.receiptKey).toBeNull();
    expect(updates).toHaveLength(0);
  });

  it("freshRetry : clé longue et commande récente seulement", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    expect(freshRetry("x".repeat(36), new Date("2026-12-15T11:00:00Z"), now)).toBe(true);
    expect(freshRetry("x".repeat(20), new Date("2026-12-15T11:00:00Z"), now)).toBe(false);
    expect(freshRetry("x".repeat(36), new Date("2026-12-14T11:00:00Z"), now)).toBe(false);
  });
});

describe("deux envois identiques en même temps", () => {
  const conflict = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
  it("signale la commande déjà créée au lieu de réessayer avec un autre code", async () => {
    const { createOrderWithCode, DuplicateOrderError } = await import("./util.js");
    let creates = 0;
    const prisma = {
      order: {
        create: async () => {
          creates++;
          throw conflict;
        },
        findFirst: async () => ({ id: "o1" }),
      },
    } as unknown as PrismaClient;
    await expect(createOrderWithCode(prisma, { clientKey: parcel.clientKey } as never)).rejects.toBeInstanceOf(DuplicateOrderError);
    expect(creates).toBe(1);
  });
  it("réessaie quand c'est le code de suivi qui collisionne", async () => {
    const { createOrderWithCode } = await import("./util.js");
    let creates = 0;
    const prisma = {
      order: {
        create: async () => {
          if (++creates === 1) throw conflict;
          return { id: "o2" };
        },
        findFirst: async () => null,
      },
    } as unknown as PrismaClient;
    await expect(createOrderWithCode(prisma, { clientKey: parcel.clientKey } as never)).resolves.toEqual({ id: "o2" });
    expect(creates).toBe(2);
  });
});
