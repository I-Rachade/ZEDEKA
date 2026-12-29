import type { Order, PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { AUTO_CANCEL_REASON, prepLate, watchStuckOrders } from "./alerts.js";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { offerView, type OfferOrderRow } from "./driverOffer.js";
import type { Notifier, PushPayload } from "./notify.js";
import { planStatus, withdrawOffers } from "./orderFlow.js";
import { AUTO_CLOSE_MS, closeDelivery, DELIVERY_CODE_MAX_FAILS, dueForAutoClose, tryDeliveryCode } from "./receipt.js";
import { restoreOrderStock } from "./stock.js";
import { advanceAllRides, SEARCH_GIVE_UP_MS, searchStartedAt } from "./zed.js";

// Audit du 15 décembre 2026, côté livreur et livraison.

type Row = Record<string, unknown>;

function recorder() {
  const pushes: { to: string; id: string; payload: PushPayload }[] = [];
  const staff: { category: string; payload: PushPayload }[] = [];
  const notifier: Notifier = {
    publicKey: "",
    push: async (to, id, payload) => (pushes.push({ to, id, payload }), 1),
    staff: async (category, payload) => (staff.push({ category, payload }), 1),
    sms: async () => {},
  } as Notifier;
  return { notifier, pushes, staff };
}

// Une ligne OrderTrack en mémoire, avec les écritures conditionnelles de Prisma utilisées par le code.
function trackTable() {
  const rows = new Map<string, Row>();
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([k, v]) => {
      if (k === "orderId") return row.orderId === v;
      if (v === null) return row[k] == null;
      if (v && typeof v === "object" && "lt" in v) return (row[k] as number) < (v as { lt: number }).lt;
      if (v && typeof v === "object" && "gt" in v) return (row[k] as number) > (v as { gt: number }).gt;
      return row[k] === v;
    });
  return {
    rows,
    upsert: async ({ where }: { where: { orderId: string } }) => {
      if (!rows.has(where.orderId)) rows.set(where.orderId, { orderId: where.orderId, deliveryCodeFails: 0 });
      return rows.get(where.orderId);
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.get(where.orderId as string);
      if (!row || !matches(row, where)) return { count: 0 };
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === "object" && "increment" in v) row[k] = (row[k] as number) + (v as { increment: number }).increment;
        else if (v && typeof v === "object" && "decrement" in v) row[k] = (row[k] as number) - (v as { decrement: number }).decrement;
        else row[k] = v;
      }
      return { count: 1 };
    },
    findUnique: async ({ where }: { where: { orderId: string } }) => rows.get(where.orderId) ?? null,
  };
}

describe("code de remise : 5 essais au plus", () => {
  it("bloque après 5 codes faux, alerte l'équipe une fois, puis refuse même le bon code", async () => {
    const orderTrack = trackTable();
    const prisma = { orderTrack } as unknown as PrismaClient;
    const { notifier, staff } = recorder();
    const order = { id: "o1", code: "ZD-1", deliveryCode: "NZINGA 42" };
    for (let i = 1; i < DELIVERY_CODE_MAX_FAILS; i++) expect(await tryDeliveryCode(prisma, notifier, order, "CHAKA 01")).toEqual({ ok: false, left: DELIVERY_CODE_MAX_FAILS - i });
    expect(staff).toHaveLength(0);
    expect(await tryDeliveryCode(prisma, notifier, order, "CHAKA 02")).toEqual({ ok: false, left: 0 });
    expect(staff).toHaveLength(1);
    expect(staff[0].payload).toMatchObject({ alarm: true, tag: "code-o1" });
    expect(await tryDeliveryCode(prisma, notifier, order, "nzinga-42")).toEqual({ ok: false, left: 0 });
    expect(staff).toHaveLength(1);
  });

  it("le bon code ne compte pas comme un essai raté", async () => {
    const orderTrack = trackTable();
    const prisma = { orderTrack } as unknown as PrismaClient;
    const order = { id: "o1", code: "ZD-1", deliveryCode: "NZINGA 42" };
    await tryDeliveryCode(prisma, recorder().notifier, order, "CHAKA 01");
    expect(await tryDeliveryCode(prisma, recorder().notifier, order, "Nzinga 42")).toMatchObject({ ok: true });
    expect(orderTrack.rows.get("o1")?.deliveryCodeFails).toBe(1);
  });
});

describe("clôture automatique : depuis l'heure du serveur", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const base = { status: "PICKED_UP" as const, receiptDisputedAt: null };
  it("une remise antidatée par l'appareil n'avance pas la clôture", () => {
    const handedOverAt = new Date(now.getTime() - AUTO_CLOSE_MS - 60_000);
    expect(dueForAutoClose({ ...base, handedOverAt, receivedAt: new Date(now.getTime() - 5 * 60_000) }, now)).toBe(false);
    expect(dueForAutoClose({ ...base, handedOverAt, receivedAt: new Date(now.getTime() - AUTO_CLOSE_MS) }, now)).toBe(true);
    // Ancienne remise sans heure du serveur : heure déclarée, comme avant.
    expect(dueForAutoClose({ ...base, handedOverAt, receivedAt: null }, now)).toBe(true);
  });
});

describe("double clôture : effets de bord pour le seul gagnant", () => {
  const settings = { raining: true, rainBonus: 200, streakBonus: 300, streakLength: 10, staffRainStreak: false, foodDriverCommission: 0, parcelDriverCommission: 80, driverSubDayPrice: 600 };
  const order = {
    id: "o1",
    code: "ZD-1",
    type: "PARCEL",
    status: "PICKED_UP",
    deliveryFee: 700,
    extraFee: 0,
    driverId: "d1",
    customerId: null,
    paymentMethod: "CASH",
    paymentStatus: "UNPAID",
    fulfillment: "DELIVERY",
    restaurantId: null,
    companyId: null,
    cashCollected: 700,
    handedOverAt: new Date("2026-12-15T11:00:00Z"),
    pickedUpAt: new Date("2026-12-15T10:40:00Z"),
  } as unknown as Order;

  function fake() {
    const state = { status: "PICKED_UP", streak: 0, writes: [] as Row[] };
    const prisma = {
      settings: { findFirst: async () => settings },
      driver: {
        findUnique: async () => ({ employment: "FREELANCE", feeMode: "PERCENT", zedekaShare: null, online: true }),
        update: async ({ data }: { data: { deliveryStreak: { increment: number } } }) => ((state.streak += data.deliveryStreak.increment), { deliveryStreak: state.streak }),
        updateMany: async () => ({ count: 1 }),
      },
      order: {
        updateMany: async ({ where, data }: { where: { status?: string }; data: Row }) => {
          if (where.status && where.status !== state.status) return { count: 0 };
          state.status = String(data.status ?? state.status);
          state.writes.push(data);
          return { count: 1 };
        },
        update: async ({ data }: { data: Row }) => (state.writes.push(data), {}),
      },
    } as unknown as PrismaClient;
    return { prisma, state };
  }

  it("planStatus ne touche à rien avant commit()", async () => {
    const { prisma, state } = fake();
    const plan = await planStatus(prisma, order, "DELIVERED");
    expect(plan.update).toMatchObject({ status: "DELIVERED", driverEarning: 560 });
    expect(state.streak).toBe(0);
    expect(await plan.commit()).toEqual({ driverEarning: 760, driverBonus: 200, driverBonusKinds: "RAIN" });
    expect(state.streak).toBe(1);
  });

  it("deux clôtures en même temps : une seule compte la série et les primes", async () => {
    const { prisma, state } = fake();
    const { notifier } = recorder();
    const results = await Promise.all([closeDelivery(prisma, notifier, order, "CUSTOMER"), closeDelivery(prisma, notifier, order, "AUTO")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(state.streak).toBe(1);
    expect(state.writes.filter((w) => "driverBonus" in w)).toHaveLength(1);
  });
});

describe("annulation : stock rendu et propositions retirées", () => {
  it("rend le stock une seule fois, seulement pour les plats suivis", async () => {
    const orderTrack = trackTable();
    const stock: Record<string, number | null> = { a: 2, b: null };
    const prisma = {
      orderTrack,
      orderItem: { findMany: async () => [{ menuItemId: "a", quantity: 2 }, { menuItemId: "a", quantity: 1 }, { menuItemId: "b", quantity: 4 }] },
      menuItem: {
        updateMany: async ({ where, data }: { where: { id: string }; data: { stock: { increment: number } } }) => {
          if (stock[where.id] == null) return { count: 0 };
          stock[where.id] = (stock[where.id] as number) + data.stock.increment;
          return { count: 1 };
        },
        findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, restaurantId: "r1", stock: stock[id] })),
      },
      menuStockMove: { createMany: async ({ data }: { data: unknown[] }) => (moves.push(...data), { count: data.length }) },
    } as unknown as PrismaClient;
    const moves: unknown[] = [];
    expect(await restoreOrderStock(prisma, "o1")).toBe(3);
    expect(await restoreOrderStock(prisma, "o1")).toBe(0);
    // Mouvement noté (synchronisé avec le serveur local), une seule fois.
    expect(moves).toEqual([{ restaurantId: "r1", menuItemId: "a", kind: "SALE_CANCEL", quantity: 3, stockAfter: 5, orderId: "o1" }]);
    expect(stock).toEqual({ a: 5, b: null });
  });

  it("withdrawOffers retire les propositions envoyées ou acceptées", async () => {
    let args: Row | null = null;
    const prisma = { driverAssignment: { updateMany: async (a: Row) => ((args = a), { count: 2 }) } } as unknown as PrismaClient;
    expect(await withdrawOffers(prisma, "o1")).toBe(2);
    expect(args).toMatchObject({ where: { orderId: "o1", status: { in: ["SENT", "ACCEPTED"] } }, data: { status: "WITHDRAWN" } });
  });
});

describe("proposition de course : vue réduite", () => {
  const row = {
    id: "o1",
    code: "ZD-1",
    type: "FOOD",
    pickupAt: null,
    distanceKm: null,
    deliveryFee: 1000,
    extraFee: 200,
    driverEarning: 0,
    paymentMethod: "CASH",
    paymentStatus: "UNPAID",
    total: 6200,
    companyId: null,
    fulfillment: "DELIVERY",
    restaurantId: "r1",
    subtotal: 5000,
    commission: 750,
    discount: 0,
    promoPayer: null,
    latitude: 6.14,
    longitude: 1.22,
    pickupLatitude: null,
    pickupLongitude: null,
    zone: { name: "Bè (centre)" },
    merchant: null,
    restaurant: { name: "Chez Ama", address: "Bd du 13 Janvier", latitude: 6.13, longitude: 1.22, _count: { deposits: 0 } },
    items: [{ quantity: 2 }, { quantity: 1 }],
  } as unknown as OfferOrderRow;

  it("ni numéros, ni adresse exacte, ni commission ; distances calculées par le serveur", () => {
    const v = offerView(row, "FREELANCE", { latitude: 6.12, longitude: 1.22 });
    const json = JSON.stringify(v);
    for (const hidden of ["customerPhone", "recipientPhone", "address\":\"", "commission", "latitude", "750"]) expect(json).not.toContain(hidden);
    expect(v).toMatchObject({ fee: 1200, cashDue: 6200, itemCount: 3, zone: { name: "Bè (centre)" }, pickup: { name: "Chez Ama", area: "Bd du 13 Janvier" } });
    expect(v.distanceKm).toBeCloseTo(1.1, 1);
    expect(v.pickupKm).toBeCloseTo(1.1, 1);
  });

  it("colis d'un particulier : pas d'adresse du retrait", () => {
    const v = offerView({ ...row, type: "PARCEL", restaurant: null, restaurantId: null, pickupLatitude: 6.13, pickupLongitude: 1.22 } as OfferOrderRow, "FREELANCE");
    expect(v.pickup).toEqual({ name: "Particulier", area: null });
    expect(v.pickupKm).toBeNull();
  });
});

describe("accepter une course annulée", () => {
  const SECRET = "a".repeat(64);
  const driver = { id: "d1", status: "APPROVED", active: true, sessionsValidFrom: null, autoOfflineAt: null, name: "Kofi" };
  const appWith = (orderStatus: string) => {
    const assignment = { id: "a1", driverId: "d1", orderId: "o1", status: "SENT", createdAt: new Date(), assignedBy: null, order: { id: "o1", code: "ZD-1", driverId: "d1", status: orderStatus, pickupAt: null }, driver: { name: "Kofi" } };
    const prisma = {
      driver: { findUnique: async () => driver, update: async () => driver },
      driverAssignment: { findUnique: async () => assignment, updateMany: async () => ({ count: 1 }) },
      order: { findUnique: async () => ({ status: orderStatus }), count: async () => 0 },
    } as unknown as PrismaClient;
    return createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminSecret: SECRET });
  };
  const auth = { Authorization: `Bearer ${issueToken(SECRET, Date.now(), "driver", "d1")}` };

  it("refuse si la commande est annulée", async () => {
    const res = await request(appWith("CANCELLED")).post("/api/livreur/assignments/a1/accept").set(auth).expect(409);
    expect(res.body.error).toMatch(/annulée/);
  });

  it("accepte une commande encore ouverte", async () => {
    await request(appWith("READY")).post("/api/livreur/assignments/a1/accept").set(auth).expect(200);
  });
});

describe("commandes bloquées", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const ago = (m: number) => new Date(now.getTime() - m * 60_000);
  const settings = { stuckPrepGraceMinutes: 10, stuckReadyMinutes: 10, stuckHandoverMinutes: 60, pendingAutoCancelMinutes: 20, freeCancellationMinutes: 5, cancellationFeePercent: 50 };

  it("préparation en retard : temps annoncé plus le délai", () => {
    expect(prepLate({ preparingAt: ago(30), confirmedAt: null, prepMinutes: 25 }, 10, now)).toBe(false);
    expect(prepLate({ preparingAt: ago(36), confirmedAt: null, prepMinutes: 25 }, 10, now)).toBe(true);
    expect(prepLate({ preparingAt: null, confirmedAt: ago(41), prepMinutes: null }, 10, now)).toBe(true);
  });

  function fake(orders: Row[]) {
    const orderTrack = trackTable();
    const writes: Row[] = [];
    const queries: Row[] = [];
    const prisma = {
      settings: { findFirst: async () => settings },
      orderTrack,
      orderItem: { findMany: async () => [] },
      menuItem: { updateMany: async () => ({ count: 0 }) },
      driverAssignment: { updateMany: async () => ({ count: 0 }) },
      order: {
        findMany: async ({ where }: { where: Row }) => {
          queries.push(where);
          const status = where.status as string | { in: string[] };
          return orders.filter((o) => (typeof status === "string" ? o.status === status : status.in.includes(o.status as string)));
        },
        updateMany: async ({ where, data }: { where: Row; data: Row }) => {
          const o = orders.find((x) => x.id === where.id && x.status === where.status);
          if (!o) return { count: 0 };
          Object.assign(o, data);
          writes.push(data);
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient;
    return { prisma, writes, queries, orderTrack };
  }

  it("alerte une seule fois par blocage", async () => {
    const orders = [
      { id: "p1", code: "ZD-P", status: "PREPARING", preparingAt: ago(50), confirmedAt: ago(52), prepMinutes: 30, restaurant: { name: "Chez Ama" } },
      { id: "r1", code: "ZD-R", status: "READY", restaurant: { name: "Chez Ama" } },
      { id: "h1", code: "ZD-H", status: "PICKED_UP", driver: { name: "Kofi" } },
    ];
    const { prisma } = fake(orders);
    const { notifier, staff } = recorder();
    expect(await watchStuckOrders(prisma, notifier, now)).toEqual({ prep: 1, ready: 1, handover: 1, cancelled: 0 });
    expect(staff.map((s) => s.payload.title)).toEqual(["Préparation en retard : ZD-P", "Prête sans livreur : ZD-R", "Livraison trop longue : ZD-H"]);
    expect(staff.every((s) => s.payload.alarm)).toBe(true);
    // Deuxième passage : déjà notées dans OrderTrack, aucune nouvelle alerte.
    expect(await watchStuckOrders(prisma, notifier, now)).toEqual({ prep: 0, ready: 0, handover: 0, cancelled: 0 });
    expect(staff).toHaveLength(3);
  });

  it("repas jamais accepté : annulé sans frais, client prévenu", async () => {
    const pending = { id: "o1", code: "ZD-1", type: "FOOD", status: "PENDING", restaurantId: "r1", customerId: "c1", fulfillment: "DELIVERY", deliveryFee: 1000, extraFee: 0, createdAt: ago(25), paymentStatus: "UNPAID", tableNumber: null, prepMinutes: null };
    const { prisma, writes } = fake([pending]);
    const { notifier, pushes, staff } = recorder();
    expect((await watchStuckOrders(prisma, notifier, now)).cancelled).toBe(1);
    expect(writes[0]).toMatchObject({ status: "CANCELLED", cancellationReason: AUTO_CANCEL_REASON, cancellationFee: 0 });
    expect(pushes.find((p) => p.to === "customer")?.payload.title).toBe("Commande ZD-1 annulée");
    expect(pushes.some((p) => p.to === "restaurant")).toBe(true);
    expect(staff.some((s) => s.payload.title === "Annulée sans réponse : ZD-1")).toBe(true);
  });
});

describe("Zed : recherche relancée après un désistement", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  it("le délai d'abandon repart du désistement", () => {
    expect(searchStartedAt({ createdAt: new Date(now.getTime() - 20 * 60_000), searchRestartedAt: new Date(now.getTime() - 60_000) })).toEqual(new Date(now.getTime() - 60_000));
    expect(searchStartedAt({ createdAt: new Date(now.getTime() - 60_000), searchRestartedAt: null })).toEqual(new Date(now.getTime() - 60_000));
  });

  it("course abandonnée : le client est prévenu", async () => {
    const rides = [{ id: "z1", customerId: "c1", createdAt: new Date(now.getTime() - SEARCH_GIVE_UP_MS - 60_000), scheduledFor: null, searchRestartedAt: null }];
    const prisma = {
      settings: { findFirst: async () => ({ zedOfferSeconds: 15, zedMaxOffers: 5 }) },
      zedRide: { findMany: async ({ where }: { where: Row }) => (where.status === "SEARCHING" ? rides : []), updateMany: async () => ({ count: 1 }) },
      zedOffer: { updateMany: async () => ({ count: 0 }) },
    } as unknown as PrismaClient;
    const { notifier, pushes } = recorder();
    await advanceAllRides(prisma, notifier, now);
    expect(pushes).toEqual([{ to: "customer", id: "c1", payload: expect.objectContaining({ title: "Aucun Zed disponible", tag: "zed-z1" }) }]);
  });
});
