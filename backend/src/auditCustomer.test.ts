import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { parcelDeliveryFee } from "./delivery.js";
import { liveBuyerMatches } from "./liveSale.js";
import { loyaltySummary } from "./loyalty.js";
import { priceOrder } from "./pricing.js";
import { newReceiptKey } from "./receipt.js";
import { ownsOrder } from "./receiptAccess.js";
import { tooFarForFood, zedekaPromoRefused } from "./routes/public.js";
import { trackUrl } from "./whatsappCatalog.js";
import { foodStep, NEW_FOOD, type CatItem, type FoodCatalog, type FoodState } from "./whatsappFood.js";

// Audit du 15 décembre 2026, côté client : fonctions pures et robot WhatsApp.

const NOON = new Date("2026-12-15T12:00:00Z");
const R = { id: "r1", slug: "chez-ama", name: "Chez Ama", minOrder: 0, delay: "20–40 min" };
const ctx = { phone: "+22890000001", keyword: null, drop: { latitude: 6.17, longitude: 1.23 } };

function catalog(menu: CatItem[], quote: FoodCatalog["quote"]): FoodCatalog {
  return {
    restaurants: async () => [R],
    menu: async () => menu,
    quote,
    place: async () => ({ code: "ZD-ABCD-EFGH", total: 2000, trackUrl: "" }),
  };
}
const fufu: CatItem = { id: "fufu", name: "Fufu", description: null, price: 1500, category: "Plats", imageUrl: null, variants: [], addons: [], requiredGroups: [], options: [] };
const withCart = (): FoodState => ({ ...NEW_FOOD, restaurant: R, name: "Ama", cart: [{ menuItemId: "fufu", name: "Fufu", quantity: 1, unit: 1500, addonIds: [], choices: [], label: "" }] });

describe("robot WhatsApp : prix de la livraison inconnu", () => {
  it("calcul en échec deux fois : « frais de livraison à confirmer », jamais 0 F", async () => {
    let calls = 0;
    const out = await foodStep("FOOD_DROP", withCart(), { type: "location", point: ctx.drop }, NOON, catalog([fufu], async () => {
      calls++;
      throw new Error("réseau");
    }), ctx);
    expect(calls).toBe(2);
    const recap = out.replies.map((r) => r.text).join("\n");
    expect(recap).toContain("Livraison : frais de livraison à confirmer");
    expect(recap).toContain("*Total : 1 500 F + livraison (frais de livraison à confirmer)*");
    expect(recap).not.toMatch(/: 0 F/);
  });

  it("un seul échec : le second essai donne le prix", async () => {
    let calls = 0;
    const out = await foodStep("FOOD_DROP", withCart(), { type: "location", point: ctx.drop }, NOON, catalog([fufu], async () => {
      if (++calls === 1) throw new Error("réseau");
      return { km: 3, fee: 500 };
    }), ctx);
    expect(out.replies.map((r) => r.text).join("\n")).toContain("*Total : 2 000 F*");
  });
});

describe("robot WhatsApp : nombre de choix par rubrique (choiceLimits)", () => {
  const khom: CatItem = {
    ...fufu,
    id: "khom",
    name: "Khom",
    addons: ["a1", "a2", "a3", "a4"].map((id) => ({ id, name: `Sauce ${id}`, price: 100, group: "Sauces" })),
    choiceLimits: [{ group: "Sauces", min: 2, max: 3 }],
  };
  const rows = (o: Awaited<ReturnType<typeof foodStep>>) => o.replies.flatMap((r) => ("list" in r ? r.list.sections.flatMap((s) => s.rows.map((x) => x.slug)) : []));
  const pick = (slug: string) => ({ type: "choice" as const, slug, text: slug });

  it("au moins 2 avant de pouvoir finir, au plus 3", async () => {
    const cat = catalog([khom], async () => ({ km: 1, fee: 500 }));
    let out = await foodStep("FOOD_VIEW", { ...NEW_FOOD, restaurant: R, viewing: "khom" }, pick("add:khom"), NOON, cat, ctx);
    expect(out.step).toBe("FOOD_ASK");
    expect(rows(out)).not.toContain("limited:done");
    out = await foodStep("FOOD_ASK", out.food, pick("addon:a1"), NOON, cat, ctx);
    expect(rows(out)).not.toContain("limited:done");
    expect(rows(out)).not.toContain("addon:a1");
    out = await foodStep("FOOD_ASK", out.food, pick("addon:a2"), NOON, cat, ctx);
    expect(rows(out)).toContain("limited:done");
    out = await foodStep("FOOD_ASK", out.food, pick("addon:a3"), NOON, cat, ctx);
    // Maximum atteint : on passe à la quantité, sans proposer une 4e sauce.
    expect(out.step).toBe("FOOD_QTY");
    expect(out.food.draft?.addonIds).toEqual(["a1", "a2", "a3"]);
    // Le panier ainsi composé passe le calcul du serveur.
    expect(() => priceOrder([{ menuItemId: "khom", quantity: 1, addonIds: out.food.draft!.addonIds }], [{ ...khom, choiceLimits: khom.choiceLimits }], 0)).not.toThrow();
  });

  it("le minimum atteint, « C'est tout » termine la rubrique", async () => {
    const cat = catalog([khom], async () => ({ km: 1, fee: 500 }));
    let out = await foodStep("FOOD_VIEW", { ...NEW_FOOD, restaurant: R, viewing: "khom" }, pick("add:khom"), NOON, cat, ctx);
    out = await foodStep("FOOD_ASK", out.food, pick("addon:a1"), NOON, cat, ctx);
    out = await foodStep("FOOD_ASK", out.food, pick("addon:a2"), NOON, cat, ctx);
    out = await foodStep("FOOD_ASK", out.food, pick("limited:done"), NOON, cat, ctx);
    expect(out.step).toBe("FOOD_QTY");
    expect(out.food.draft?.addonIds).toEqual(["a1", "a2"]);
  });
});

describe("lien de suivi WhatsApp", () => {
  it("clé du reçu dans le fragment #k=, jamais une valeur douteuse", () => {
    expect(trackUrl("https://zedeka.tg/", "ZD-AAAA-BBBB", "AbCdEfGhIjKlMnOpQrStUv")).toBe("https://zedeka.tg/commande/ZD-AAAA-BBBB#k=AbCdEfGhIjKlMnOpQrStUv");
    expect(trackUrl("https://zedeka.tg", "ZD-AAAA-BBBB", null)).toBe("https://zedeka.tg/commande/ZD-AAAA-BBBB");
    expect(trackUrl("https://zedeka.tg", "ZD-AAAA-BBBB", "<script>")).toBe("https://zedeka.tg/commande/ZD-AAAA-BBBB");
  });
});

describe("accès au détail d'une commande", () => {
  it("ancienne commande sans compte ni clé : refusée ; clé du reçu ou compte : accepté", () => {
    const { key, hash } = newReceiptKey();
    expect(ownsOrder({ customerId: null, receiptKeyHash: null }, null, undefined)).toBe(false);
    expect(ownsOrder({ customerId: null, receiptKeyHash: hash }, null, key)).toBe(true);
    expect(ownsOrder({ customerId: null, receiptKeyHash: hash }, null, newReceiptKey().key)).toBe(false);
    expect(ownsOrder({ customerId: "c1", receiptKeyHash: null }, "c1", undefined)).toBe(true);
    expect(ownsOrder({ customerId: "c1", receiptKeyHash: null }, "c2", undefined)).toBe(false);
  });
});

describe("codes promo et distance maximale", () => {
  it("code payé par Zedeka : refusé à table et en retrait payé en espèces, même règle à la caisse", () => {
    expect(zedekaPromoRefused("ZEDEKA", { onSite: false, fulfillment: "PICKUP", paymentMethod: "CASH" })).toBe(true);
    expect(zedekaPromoRefused("ZEDEKA", { onSite: true, fulfillment: "PICKUP", paymentMethod: "MOBILE_MONEY" })).toBe(true);
    expect(zedekaPromoRefused("ZEDEKA", { onSite: false, fulfillment: "PICKUP", paymentMethod: "MOBILE_MONEY" })).toBe(false);
    expect(zedekaPromoRefused("ZEDEKA", { onSite: false, fulfillment: "DELIVERY", paymentMethod: "CASH" })).toBe(false);
    expect(zedekaPromoRefused("RESTAURANT", { onSite: true, fulfillment: "PICKUP", paymentMethod: "CASH" })).toBe(false);
  });

  it("trop loin : au-delà de foodMaxKm ; 0 ou distance inconnue : accepté", () => {
    expect(tooFarForFood({ foodMaxKm: 15 }, 15.4)).toBe(true);
    expect(tooFarForFood({ foodMaxKm: 15 }, 15)).toBe(false);
    expect(tooFarForFood({ foodMaxKm: 15 }, null)).toBe(false);
    expect(tooFarForFood({ foodMaxKm: 0 }, 40)).toBe(false);
  });
});

describe("vente en live : panier réservé à l'acheteur", () => {
  it("numéro laissé pendant le live : seul ce numéro commande ; panier sans numéro : le code suffit", () => {
    expect(liveBuyerMatches("+22890112233", "90 11 22 33")).toBe(true);
    expect(liveBuyerMatches("+22890112233", "91 00 00 00")).toBe(false);
    expect(liveBuyerMatches("+22890112233", "")).toBe(false);
    expect(liveBuyerMatches(null, "91 00 00 00")).toBe(true);
  });
});

describe("plat retiré de la carte", () => {
  it("message avec le nom du plat, jamais son identifiant", () => {
    expect(() => priceOrder([{ menuItemId: "cm123", quantity: 1 }], [], 0, new Map([["cm123", "Poulet DG"]]))).toThrow("Article indisponible : « Poulet DG »");
    expect(() => priceOrder([{ menuItemId: "cm123", quantity: 1 }], [], 0)).toThrow("Article indisponible : un plat retiré de la carte");
  });
});

describe("colis programmé : supplément de l'heure du retrait", () => {
  const grid = { parcelPricingMode: "GRID", gridTier1Km: 3, gridTier1Fee: 500, gridTier2Km: 6, gridTier2Fee: 800, gridTier3Fee: 1200, nightSurcharge: 300, weekendSurcharge: 200, dayStartHour: 8, nightStartHour: 20 };
  it("commande le jour pour un retrait la nuit : supplément de nuit", () => {
    // Mardi 15 décembre 2026 : 10 h (jour), 21 h (nuit).
    expect(parcelDeliveryFee(grid as never, 2, new Date("2026-12-15T10:00:00Z"))).toBe(500);
    expect(parcelDeliveryFee(grid as never, 2, new Date("2026-12-15T21:00:00Z"))).toBe(800);
    // Samedi 19 décembre, en journée : supplément de week-end.
    expect(parcelDeliveryFee(grid as never, 2, new Date("2026-12-19T10:00:00Z"))).toBe(700);
  });
});

describe("fidélité", () => {
  it("les commandes facturées à l'entreprise ne rapportent pas de points", async () => {
    const wheres: Record<string, unknown>[] = [];
    const prisma = {
      order: {
        aggregate: async ({ where }: { where: Record<string, unknown> }) => {
          wheres.push(where);
          return { _sum: { total: 0, loyaltyRedeemed: 0 } };
        },
      },
    } as unknown as PrismaClient;
    await loyaltySummary(prisma, "c1", { loyaltySpendPerPoint: 100, loyaltyRewardPoints: 50 } as never);
    expect(wheres[0]).toMatchObject({ customerId: "c1", status: "DELIVERED", companyId: null });
  });
});
