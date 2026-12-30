import { describe, expect, it } from "vitest";
import { answerReceipt, AUTO_CLOSE_MS, codeMatches, DELIVERY_NAMES, dueForAutoClose, newDeliveryCode, newReceiptKey, receiptAllowed, receiptState, RATING_WINDOW_MS } from "./receipt.js";

const now = new Date("2026-11-01T20:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const base = { status: "PICKED_UP" as const, handedOverAt: null, receiptDisputedAt: null, deliveredAt: null, driverId: "d1", ratedAt: null, fulfillment: "DELIVERY" as const };

describe("clôture par le client", () => {
  it("attend le client une fois la remise déclarée par le livreur", () => {
    expect(receiptState(base, now)).toBeNull();
    expect(receiptState({ ...base, handedOverAt: ago(60_000) }, now)).toBe("CONFIRM");
    expect(receiptState({ ...base, handedOverAt: ago(60_000), receiptDisputedAt: now }, now)).toBe("DISPUTED");
  });

  it("laisse noter une livraison clôturée par code ou automatiquement, pendant 7 jours", () => {
    const delivered = { ...base, status: "DELIVERED" as const, deliveredAt: ago(3_600_000) };
    expect(receiptState(delivered, now)).toBe("RATE");
    expect(receiptState({ ...delivered, ratedAt: now }, now)).toBeNull();
    expect(receiptState({ ...delivered, deliveredAt: ago(RATING_WINDOW_MS + 1) }, now)).toBeNull();
    expect(receiptState({ ...delivered, driverId: null }, now)).toBeNull();
  });

  it("laisse noter le restaurant d'un repas sans livreur (à table, à emporter)", () => {
    const table = { ...base, status: "DELIVERED" as const, deliveredAt: ago(3_600_000), driverId: null, fulfillment: "PICKUP" as const, type: "FOOD" as const, restaurantId: "r1" };
    expect(receiptState(table, now)).toBe("RATE");
    expect(receiptState({ ...table, ratedAt: now }, now)).toBeNull();
    expect(receiptState({ ...table, type: "PARCEL" as const }, now)).toBeNull();
  });

  it("clôture d'elle-même après 30 min sans réponse, sauf contestation", () => {
    expect(dueForAutoClose({ ...base, handedOverAt: ago(AUTO_CLOSE_MS - 1000) }, now)).toBe(false);
    expect(dueForAutoClose({ ...base, handedOverAt: ago(AUTO_CLOSE_MS) }, now)).toBe(true);
    expect(dueForAutoClose({ ...base, handedOverAt: ago(AUTO_CLOSE_MS), receiptDisputedAt: now }, now)).toBe(false);
    expect(dueForAutoClose({ ...base, status: "DELIVERED", handedOverAt: ago(AUTO_CLOSE_MS) }, now)).toBe(false);
  });

  it("code de remise : nom historique africain et 2 chiffres", () => {
    expect(DELIVERY_NAMES).toHaveLength(100);
    expect(new Set(DELIVERY_NAMES).size).toBe(100);
    expect(newDeliveryCode(() => 0)).toBe("SOUNDIATA 00");
    const draws = [0.015, 0.425];
    expect(newDeliveryCode(() => draws.shift()!)).toBe("NZINGA 42");
    expect(newDeliveryCode(() => 0.99999)).toBe(`${DELIVERY_NAMES[99]} 99`);
    for (let i = 0; i < 50; i++) expect(newDeliveryCode()).toMatch(/^[A-Z]+ \d{2}$/);
    expect(codeMatches("NZINGA 42", "nzinga42")).toBe(true);
    expect(codeMatches("NZINGA 42", " Nzinga-42 ")).toBe(true);
    expect(codeMatches("CLEOPATRE 07", "Cléopâtre 07")).toBe(true);
    expect(codeMatches("NZINGA 42", "NZINGA 43")).toBe(false);
    expect(codeMatches("NZINGA 42", "CHAKA 42")).toBe(false);
    expect(codeMatches(null, "NZINGA 42")).toBe(false);
    expect(codeMatches("NZINGA 42", undefined)).toBe(false);
  });

  it("anciens codes à 4 chiffres toujours acceptés", () => {
    expect(codeMatches("0042", "00 42")).toBe(true);
    expect(codeMatches("0042", "0043")).toBe(false);
  });
});

describe("réponse du client sans compte", () => {
  it("demande la clé gardée sur l'appareil qui a commandé, pas seulement le code de la commande", () => {
    const { key, hash } = newReceiptKey();
    const guest = { customerId: null, receiptKeyHash: hash };
    expect(receiptAllowed(guest, null, key)).toBe(true);
    expect(receiptAllowed(guest, null, undefined)).toBe(false);
    expect(receiptAllowed(guest, null, newReceiptKey().key)).toBe(false);
    // Ancienne commande sans clé : comme avant.
    expect(receiptAllowed({ customerId: null, receiptKeyHash: null }, null, undefined)).toBe(true);
    // Commande d'un compte : seul ce compte, la clé n'y change rien.
    expect(receiptAllowed({ customerId: "c1", receiptKeyHash: null }, "c1", undefined)).toBe(true);
    expect(receiptAllowed({ customerId: "c1", receiptKeyHash: hash }, "c2", key)).toBe(false);
  });
});

describe("avis après la commande", () => {
  const delivered = (o: Record<string, unknown>) =>
    ({ id: "o1", code: "ZD-1", status: "DELIVERED", handedOverAt: null, receiptDisputedAt: null, deliveredAt: ago(60_000), ratedAt: null, fulfillment: "DELIVERY", type: "FOOD", restaurantId: "r1", driverId: "d1", ...o }) as never;
  const setup = () => {
    const updates: Record<string, unknown>[] = [];
    const prisma = { order: { update: async ({ data }: { data: Record<string, unknown> }) => updates.push(data) } } as never;
    const notifier = { push: async () => {}, staff: async () => {} } as never;
    return { prisma, notifier, updates };
  };

  it("repas à table : la note du restaurant suffit, sans livreur", async () => {
    const { prisma, notifier, updates } = setup();
    await answerReceipt(prisma, notifier, delivered({ driverId: null, fulfillment: "PICKUP" }), { received: true, restaurantRating: 5, comment: "Très bon" }, now);
    expect(updates[0]).toMatchObject({ driverRating: null, restaurantRating: 5, ratingComment: "Très bon" });
    await expect(answerReceipt(prisma, notifier, delivered({ driverId: null, fulfillment: "PICKUP" }), { received: true }, now)).rejects.toThrow("note pour le restaurant");
  });

  it("livraison : la note du livreur reste obligatoire", async () => {
    const { prisma, notifier, updates } = setup();
    await expect(answerReceipt(prisma, notifier, delivered({}), { received: true, restaurantRating: 4 }, now)).rejects.toThrow("note pour le livreur");
    await answerReceipt(prisma, notifier, delivered({}), { received: true, driverRating: 4 }, now);
    expect(updates[0]).toMatchObject({ driverRating: 4, restaurantRating: null });
  });
});
