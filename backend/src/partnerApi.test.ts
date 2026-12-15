import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { Notifier } from "./notify.js";
import { acceptBy, hashPartnerToken, newPartnerToken, offerToPartners, partnerStatus, partnerView, pushPartnerStatuses, releaseExpiredPartnerOrders, signBody, RELEASE_REASON, statementLine, statementTotals, type Fetcher } from "./partnerApi.js";

const now = new Date("2026-12-08T08:00:00Z");
const base = {
  code: "ZK1234",
  status: "PENDING" as const,
  driverId: null as string | null,
  createdAt: new Date(now.getTime() - 30_000),
  pickedUpAt: null,
  deliveredAt: null,
  cancelledAt: null,
  cancellationReason: null,
  deliveryFee: 1000,
  extraFee: 0,
  total: 6000,
  codAmount: 5000,
  payer: "RECIPIENT" as const,
};

const link = { ref: "ASG-1", releasedAt: null };

describe("API partenaires : clés et signature", () => {
  it("crée une clé zdk_ dont seule l'empreinte est gardée", () => {
    const k = newPartnerToken();
    expect(k.token.startsWith("zdk_")).toBe(true);
    expect(k.hash).toBe(hashPartnerToken(k.token));
    expect(k.hash).not.toContain(k.token);
    expect(k.token.startsWith(k.prefix)).toBe(true);
  });

  it("signe « horodatage.corps » en HMAC-SHA256", () => {
    const expected = "sha256=" + createHmac("sha256", "whsec_x").update('1700000000.{"a":1}').digest("hex");
    expect(signBody("whsec_x", "1700000000", '{"a":1}')).toBe(expected);
  });
});

describe("API partenaires : statut vu par le partenaire", () => {
  it("suit la course de bout en bout", () => {
    expect(partnerStatus(base, null)).toBe("pending");
    expect(partnerStatus({ ...base, driverId: "d1", status: "CONFIRMED" }, null)).toBe("accepted");
    expect(partnerStatus({ ...base, driverId: "d1", status: "PICKED_UP" }, null)).toBe("picked_up");
    expect(partnerStatus({ ...base, driverId: "d1", status: "DELIVERED" }, null)).toBe("delivered");
    expect(partnerStatus({ ...base, status: "CANCELLED" }, null)).toBe("cancelled");
    expect(partnerStatus({ ...base, status: "CANCELLED" }, now)).toBe("released");
  });

  it("ne donne que le prénom du livreur et la position pendant la course", () => {
    const position = { latitude: 6.13, longitude: 1.22, at: now };
    const waiting = partnerView(base, link, { windowSec: 60, driverName: null, position });
    expect(waiting.position).toBeNull();
    expect(waiting.acceptBy).toBe(acceptBy(base.createdAt, 60).toISOString());
    expect(waiting.payer).toBe("CUSTOMER");
    expect(waiting.ref).toBe("ASG-1");
    const riding = partnerView({ ...base, driverId: "d1", status: "PICKED_UP" }, link, { windowSec: 60, driverName: "Koffi Mensah", position });
    expect(riding.courier).toEqual({ firstName: "Koffi" });
    expect(riding.position?.latitude).toBe(6.13);
    expect(JSON.stringify(riding)).not.toContain("Mensah");
  });
});

describe("API partenaires : tâches de la minute", () => {
  const notifier = { staff: async () => 0 } as unknown as Notifier;

  it("rend au partenaire une course sans livreur Zedeka après le délai de priorité", async () => {
    const updates: unknown[] = [];
    const withdrawn: unknown[] = [];
    const released: unknown[] = [];
    const partner = { name: "Asigame Live", priorityWindowSec: 60 };
    const prisma = {
      partnerOrder: {
        findMany: async () => [
          { id: "l1", order: { id: "o1", code: "A", createdAt: new Date(now.getTime() - 61_000) }, partner },
          { id: "l2", order: { id: "o2", code: "B", createdAt: new Date(now.getTime() - 10_000) }, partner },
        ],
        update: async (args: unknown) => released.push(args),
      },
      order: { updateMany: async (args: unknown) => (updates.push(args), { count: 1 }) },
      driverAssignment: { updateMany: async (args: unknown) => (withdrawn.push(args), { count: 1 }) },
    } as unknown as PrismaClient;
    expect(await releaseExpiredPartnerOrders(prisma, notifier, now)).toBe(1);
    expect(JSON.stringify(updates[0])).toContain(RELEASE_REASON);
    expect(JSON.stringify(updates[0])).toContain('"id":"o1"');
    expect(JSON.stringify(withdrawn[0])).toContain('"status":"WITHDRAWN"');
    expect(JSON.stringify(released)).toContain('"id":"l1"');
    expect(JSON.stringify(released)).not.toContain('"id":"l2"');
  });

  it("envoie un statut signé une seule fois et réessaie si le partenaire ne répond pas", async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    let ok = false;
    const fetcher: Fetcher = async (url, init) => (calls.push({ url, ...init }), { ok, status: ok ? 200 : 500 });
    const synced: unknown[] = [];
    const partner = { webhookUrl: "https://asigame.example/zedeka", webhookSecret: "whsec_x", priorityWindowSec: 60, active: true };
    const order = { ...base, id: "o1", driver: null };
    const prisma = {
      partnerOrder: {
        findMany: async () => [
          { id: "l1", ref: "ASG-1", releasedAt: null, syncedStatus: null, partner, order },
          { id: "l2", ref: "ASG-2", releasedAt: null, syncedStatus: "pending", partner, order },
        ],
        update: async (args: unknown) => synced.push(args),
      },
    } as unknown as PrismaClient;
    expect(await pushPartnerStatuses(prisma, fetcher, now)).toBe(0);
    expect(synced).toHaveLength(0);
    ok = true;
    expect(await pushPartnerStatuses(prisma, fetcher, now)).toBe(1);
    expect(calls).toHaveLength(2);
    const last = calls[1];
    expect(last.headers["X-Zedeka-Signature"]).toBe(signBody("whsec_x", last.headers["X-Zedeka-Timestamp"], last.body));
    expect(JSON.parse(last.body).event).toBe("delivery.status");
  });

  it("propose une course Zedeka sans livreur, sans numéro de téléphone", async () => {
    const calls: { body: string }[] = [];
    const fetcher: Fetcher = async (_url, init) => (calls.push(init), { ok: true, status: 200 });
    const marked: unknown[] = [];
    const prisma = {
      partnerOrder: { create: async (args: unknown) => (marked.push(args), { id: "l9" }), deleteMany: async () => ({ count: 1 }) },
      apiPartner: { findMany: async () => [{ id: "p1", offerUrl: "https://asigame.example/offres", webhookSecret: "whsec_x", offerAfterSec: 120 }] },
      order: {
        findMany: async () => [
          {
            id: "o9", code: "ZK9", type: "PARCEL", createdAt: new Date(now.getTime() - 130_000), restaurant: null,
            pickupAddress: "Bè", pickupLatitude: 6.13, pickupLongitude: 1.23, address: "Tokoin", latitude: 6.15, longitude: 1.21,
            customerPhone: "+22890000000", recipientPhone: "+22891111111",
            distanceKm: 3, deliveryFee: 1000, extraFee: 0, total: 1000, subtotal: 0, codAmount: 0, payer: "SENDER", paymentMethod: "CASH", note: null,
          },
        ],
      },
    } as unknown as PrismaClient;
    expect(await offerToPartners(prisma, fetcher, now)).toBe(1);
    const body = JSON.parse(calls[0].body);
    expect(body.event).toBe("job.offer");
    expect(body.job.code).toBe("ZK9");
    expect(calls[0].body).not.toContain("+228");
    expect(JSON.stringify(marked[0])).toContain('"partnerId":"p1"');
    expect(JSON.stringify(marked[0])).toContain('"direction":"OFFER"');
  });
});

describe("API partenaires : proposition ratée", () => {
  it("retire le lien si le partenaire ne répond pas, pour réessayer à la minute suivante", async () => {
    const deleted: unknown[] = [];
    const prisma = {
      apiPartner: { findMany: async () => [{ id: "p1", offerUrl: "https://asigame.example/offres", webhookSecret: "whsec_x", offerAfterSec: 120 }] },
      partnerOrder: { create: async () => ({ id: "l9" }), deleteMany: async (args: unknown) => (deleted.push(args), { count: 1 }) },
      order: {
        findMany: async () => [
          { id: "o9", code: "ZK9", type: "PARCEL", createdAt: new Date(now.getTime() - 130_000), restaurant: null, pickupAddress: "Bè", pickupLatitude: 6.13, pickupLongitude: 1.23, address: "Tokoin", latitude: 6.15, longitude: 1.21, distanceKm: 3, deliveryFee: 1000, extraFee: 0, total: 1000, subtotal: 0, codAmount: 0, payer: "SENDER", paymentMethod: "CASH", note: null },
        ],
      },
    } as unknown as PrismaClient;
    const down: Fetcher = async () => ({ ok: false, status: 503 });
    expect(await offerToPartners(prisma, down, now)).toBe(0);
    expect(JSON.stringify(deleted[0])).toContain('"takenAt":null');
  });
});

describe("relevé mensuel d'un partenaire, API 1 (audit du 15 décembre 2026)", () => {
  const base = { code: "ZD-1", deliveredAt: new Date("2026-12-10T10:00:00Z"), codAmount: 10000, cashCollected: null, total: 11500, deliveryFee: 1500, extraFee: 0, discount: 0, payer: "RECIPIENT", paymentMethod: "CASH" as const, paymentStatus: "UNPAID" as const };

  it("espèces encaissées, livraison payée par le client : articles reversés, rien facturé", () => {
    expect(statementLine(base)).toMatchObject({ collected: 11500, codOwed: 10000, feesBilled: 0, net: 10000 });
  });

  it("montant déclaré par le livreur plutôt que le total", () => {
    expect(statementLine({ ...base, cashCollected: 9500 })).toMatchObject({ collected: 9500, codOwed: 8000 });
  });

  it("livraison payée par le marchand : facturée et déduite", () => {
    const line = statementLine({ ...base, payer: "SENDER", total: 10000, extraFee: 200, discount: 100 });
    expect(line).toMatchObject({ codOwed: 10000, feesBilled: 1600, net: 8400 });
  });

  it("payé en ligne à Zedeka ; sans article à encaisser le partenaire doit les frais", () => {
    expect(statementLine({ ...base, paymentMethod: "MOBILE_MONEY", paymentStatus: "PAID" })).toMatchObject({ collected: 11500, codOwed: 10000 });
    const fees = statementLine({ ...base, codAmount: 0, total: 0, payer: "SENDER" });
    expect(fees).toMatchObject({ codOwed: 0, feesBilled: 1500, net: -1500 });
    expect(statementTotals([statementLine(base), fees])).toMatchObject({ orders: 2, codOwed: 10000, feesBilled: 1500, net: 8500 });
  });
});
