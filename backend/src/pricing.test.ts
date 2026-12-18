import { describe, expect, it } from "vitest";
import { foodDetails, formatFcfa, normalizeCode, orderCode, priceOrder, whatsappMessage, whatsappUrl } from "./pricing.js";

const items = [
  { id: "a", name: "Riz", price: 2500, variants: [], addons: [] },
  { id: "b", name: "Bissap", price: 500, variants: [], addons: [] },
];

describe("priceOrder", () => {
  it("calcule le total avec les prix de la base et fusionne les doublons", () => {
    const r = priceOrder(
      [
        { menuItemId: "a", quantity: 1 },
        { menuItemId: "b", quantity: 2 },
        { menuItemId: "a", quantity: 1 },
      ],
      items,
      1000,
    );
    expect(r.subtotal).toBe(6000);
    expect(r.total).toBe(7000);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toMatchObject({ menuItemId: "a", quantity: 2, unitPrice: 2500 });
  });

  it("garde l'instruction du client dans le libellé et sépare les lignes qui en ont une", () => {
    const steak = { id: "s", name: "Steak", price: 4400, variants: [], addons: [{ id: "cola", name: "Coca Cola", price: 800 }] };
    const r = priceOrder(
      [
        { menuItemId: "s", quantity: 1, addonIds: ["cola"], note: "  bien   cuit · sans sel " },
        { menuItemId: "s", quantity: 1, addonIds: ["cola"] },
        { menuItemId: "s", quantity: 1, addonIds: ["cola"], note: "bien cuit - sans sel" },
      ],
      [steak],
      0,
    );
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toMatchObject({ variantName: "Note : bien cuit - sans sel", quantity: 2, unitPrice: 5200 });
    expect(r.lines[1]).toMatchObject({ variantName: null, quantity: 1 });
  });

  it("exige un supplément et un seul dans une rubrique obligatoire du plat", () => {
    const steak = {
      id: "s",
      name: "Steak",
      price: 4400,
      variants: [],
      requiredGroups: ["Accompagnement", "Sauce"], // « Sauce » : aucun supplément de ce nom, ignorée
      addons: [
        { id: "frites", name: "Frites", price: 1500, group: "Accompagnement" },
        { id: "riz", name: "Riz", price: 1000, group: "Accompagnement" },
        { id: "cola", name: "Coca Cola", price: 800, group: "Boissons" },
      ],
    };
    expect(() => priceOrder([{ menuItemId: "s", quantity: 1, addonIds: ["cola"] }], [steak], 0)).toThrow("Choisissez « Accompagnement »");
    expect(() => priceOrder([{ menuItemId: "s", quantity: 1, addonIds: ["frites", "riz"] }], [steak], 0)).toThrow("Un seul choix « Accompagnement »");
    expect(priceOrder([{ menuItemId: "s", quantity: 1, addonIds: ["riz", "cola"] }], [steak], 0).subtotal).toBe(6200);
  });

  it("nombre de choix par rubrique : un minimum avant de commander, un maximum", () => {
    const khom = {
      id: "k",
      name: "Plat de Khom",
      price: 300,
      variants: [],
      choiceLimits: [{ group: "Accompagnements", min: 2, max: 3 }, { group: "Vide", min: 1, max: null }],
      addons: ["a", "b", "c", "d"].map((id) => ({ id, name: `Poisson ${id}`, price: 100, group: "Accompagnements" })).concat([{ id: "j", name: "Jus", price: 200, group: "Boissons" }]),
    };
    const order = (addonIds: string[]) => priceOrder([{ menuItemId: "k", quantity: 1, addonIds }], [khom], 0);
    expect(() => order(["a", "j"])).toThrow("Choisissez au moins 2 « Accompagnements »");
    expect(() => order(["a", "b", "c", "d"])).toThrow("Au plus 3 « Accompagnements »");
    expect(order(["a", "b", "j"]).subtotal).toBe(700);
    expect(order(["a", "b", "c"]).subtotal).toBe(600);
  });

  it("plat à composer : prix par boule, minimum de boules, suppléments comptés une fois", () => {
    const khom = { id: "k", name: "Plat de Khom", price: 300, variants: [], unitName: "boule", minUnits: 2, addons: [{ id: "s", name: "Sardine", price: 100, group: "Accompagnements" }] };
    const r = priceOrder([{ menuItemId: "k", quantity: 1, units: 3, addonIds: ["s"] }], [khom], 0);
    expect(r.subtotal).toBe(1000);
    expect(r.lines[0].variantName).toBe("3 × boule");
    expect(priceOrder([{ menuItemId: "k", quantity: 2 }], [khom], 0).subtotal).toBe(1200); // absent : le minimum
    expect(() => priceOrder([{ menuItemId: "k", quantity: 1, units: 1 }], [khom], 0)).toThrow("Au moins 2 boule");
    // Plat ordinaire : units ignoré.
    expect(priceOrder([{ menuItemId: "a", quantity: 1, units: 5 }], items, 0).subtotal).toBe(2500);
  });

  it("refuse un article inconnu", () => {
    expect(() => priceOrder([{ menuItemId: "x", quantity: 1 }], items, 1000)).toThrow();
  });

  const fufu = {
    id: "f",
    name: "Fufu",
    price: 2000,
    variants: [{ id: "g", name: "Grande", price: 3000 }],
    addons: [],
    options: [
      { name: "Sauce", values: ["Arachide", "Tomate"] },
      { name: "Piment", values: ["Doux", "Fort"] },
    ],
  };

  it("garde les choix sans prix dans le libellé et sépare les lignes de choix différents", () => {
    const r = priceOrder(
      [
        { menuItemId: "f", quantity: 1, variantId: "g", choices: ["Arachide", "Fort"] },
        { menuItemId: "f", quantity: 1, variantId: "g", choices: ["Tomate", "Fort"] },
        { menuItemId: "f", quantity: 1, variantId: "g", choices: ["Arachide", "Fort"] },
      ],
      [fufu],
      0,
    );
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toMatchObject({ variantName: "Grande · Sauce : Arachide · Piment : Fort", quantity: 2, unitPrice: 3000 });
    expect(r.subtotal).toBe(9000);
  });

  it("demande un choix par groupe, parmi ceux proposés", () => {
    expect(() => priceOrder([{ menuItemId: "f", quantity: 1, variantId: "g", choices: ["Arachide"] }], [fufu], 0)).toThrow("Choisissez « Piment »");
    expect(() => priceOrder([{ menuItemId: "f", quantity: 1, variantId: "g", choices: ["Gombo", "Fort"] }], [fufu], 0)).toThrow("Choisissez « Sauce »");
  });

  it("refuse une réponse épuisée et garde les autres", () => {
    const khom = { id: "k", name: "Khom", price: 100, variants: [], addons: [], options: [{ name: "Type de khom", values: ["Khom rouge", "Khom blanc"], off: ["Khom blanc"] }], stock: null };
    expect(() => priceOrder([{ menuItemId: "k", quantity: 1, choices: ["Khom blanc"] }], [khom], 0)).toThrow("« Khom blanc » est épuisé");
    expect(priceOrder([{ menuItemId: "k", quantity: 1, choices: ["Khom rouge"] }], [khom], 0).lines[0].variantName).toBe("Type de khom : Khom rouge");
    const none = { ...khom, options: [{ name: "Type de khom", values: ["Khom rouge", "Khom blanc"], off: ["Khom rouge", "Khom blanc"] }] };
    expect(() => priceOrder([{ menuItemId: "k", quantity: 1, choices: [""] }], [none], 0)).toThrow("« Type de khom » est épuisé");
  });

  it("accepte une question facultative laissée vide, et plusieurs réponses quand le restaurant le permet", () => {
    const burger = {
      id: "b",
      name: "Burger",
      price: 2500,
      variants: [],
      addons: [],
      options: [
        { name: "Cuisson", values: ["Saignant", "À point"] },
        { name: "Garniture", values: ["Oignon", "Piment", "Tomate"], optional: true, multiple: true, max: 2 },
        { name: "Sauce", values: ["Mayo", "Ketchup"], optional: true },
      ],
    };
    const one = (choices: string[]) => priceOrder([{ menuItemId: "b", quantity: 1, choices }], [burger], 0);
    expect(one(["À point", "", ""]).lines[0].variantName).toBe("Cuisson : À point");
    expect(one(["À point", "Oignon, Piment", "Mayo"]).lines[0].variantName).toBe("Cuisson : À point · Garniture : Oignon, Piment · Sauce : Mayo");
    expect(() => one(["", "", ""])).toThrow("Choisissez « Cuisson »");
    expect(() => one(["À point", "Oignon, Piment, Tomate", ""])).toThrow("Au plus 2 « Garniture »");
    expect(() => one(["À point", "", "Mayo, Ketchup"])).toThrow("Un seul choix « Sauce »");
    expect(() => one(["À point", "Gombo", ""])).toThrow("Choisissez « Garniture »");
  });

  it("respecte le stock, toutes variantes confondues", () => {
    const pagne = { id: "p", name: "Pagne", price: 5000, variants: [], addons: [], stock: 2 };
    expect(priceOrder([{ menuItemId: "p", quantity: 2 }], [pagne], 0).subtotal).toBe(10000);
    expect(() => priceOrder([{ menuItemId: "p", quantity: 3 }], [pagne], 0)).toThrow("Plus que 2");
    expect(() => priceOrder([{ menuItemId: "p", quantity: 1 }], [{ ...pagne, stock: 0 }], 0)).toThrow("épuisé");
    expect(priceOrder([{ menuItemId: "p", quantity: 30 }], [{ ...pagne, stock: null }], 0).lines[0].quantity).toBe(30);
  });
});

describe("format et WhatsApp", () => {
  it("formate les montants en FCFA", () => {
    expect(formatFcfa(13500)).toBe("13 500 FCFA");
  });

  it("génère un code de 8 caractères", () => {
    expect(orderCode()).toMatch(/^ZD-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  });

  it("remet en forme un code saisi à la main", () => {
    expect(normalizeCode(" zd k7mq 3xpa ")).toBe("ZD-K7MQ-3XPA");
    expect(normalizeCode("ZDK7MQ3XPA")).toBe("ZD-K7MQ-3XPA");
    expect(normalizeCode("zl-k7mq-3xpa")).toBe("ZL-K7MQ-3XPA");
    expect(normalizeCode("zd-b4q4")).toBe("ZD-B4Q4");
    expect(normalizeCode("zdb4q4")).toBe("ZD-B4Q4");
  });

  it("construit le message et le lien", () => {
    const msg = whatsappMessage({
      code: "ZD-AAAA",
      title: "Restaurant : Chez Tante Ama",
      zoneName: "Zone 1",
      customerName: "Kossi",
      customerPhone: "90000000",
      address: "Tokoin",
      paymentMethod: "CASH",
      details: foodDetails([{ menuItemId: "a", name: "Riz", variantName: null, addons: [], unitPrice: 2500, quantity: 2 }]),
      subtotal: 5000,
      deliveryFee: 1000,
      total: 6000,
    });
    expect(msg).toContain("2 x Riz (5 000 FCFA)");
    expect(msg).toContain("Total : 6 000 FCFA");
    expect(whatsappUrl("22890000000", msg)).toMatch(/^https:\/\/wa\.me\/22890000000\?text=/);
  });
});
