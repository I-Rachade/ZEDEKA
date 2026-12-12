import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { checkAiRows, claudeAnalyzer, keywordAnalysis, phoneIn, productsIn, quantityIn, type LiveProduct } from "./liveIntent.js";

// Vente en live, étape 2 : lecture des commentaires du live.
const P = (id: string, name: string, over: Partial<LiveProduct> = {}): LiveProduct => ({ id, name, price: 5000, variants: [], options: [], ...over });
const PRODUCTS = [
  P("sac", "Sac rouge"),
  P("sacb", "Sac bleu"),
  P("robe", "Robe wax", { variants: [{ id: "v-m", name: "M", price: 10000 }, { id: "v-xl", name: "XL", price: 12000 }] }),
  P("pagne", "Pagne", { options: [{ name: "Couleur", values: ["Bleu", "Vert"] }] }),
];
const c = (text: string, seq = 1) => ({ seq, user: "ama", nickname: "Ama", text });

describe("mots clés", () => {
  it("numéro du Togo dans le commentaire", () => {
    expect(phoneIn("mon num 90 12 34 56")).toBe("+22890123456");
    expect(phoneIn("+228 70.11.22.33 svp")).toBe("+22870112233");
    expect(phoneIn("2 sacs stp")).toBeNull();
  });

  it("quantité, sans compter les chiffres du numéro", () => {
    expect(quantityIn("je prends 3 sacs")).toBe(3);
    expect(quantityIn("x2 pour moi")).toBe(2);
    expect(quantityIn("deux robes")).toBe(2);
    expect(quantityIn("moi 90123456")).toBe(1);
  });

  it("article cité : nom complet, mots, ou mot propre à un article", () => {
    expect(productsIn("je veux le sac rouge", PRODUCTS).map((p) => p.id)).toEqual(["sac"]);
    expect(productsIn("sacs bleus pour moi", PRODUCTS).map((p) => p.id)).toEqual(["sacb"]);
    expect(productsIn("un sac", PRODUCTS)).toEqual([]);
    expect(productsIn("la robe", PRODUCTS).map((p) => p.id)).toEqual(["robe"]);
  });

  it("intention : achat, annulation, question, autre", () => {
    expect(keywordAnalysis(c("je prends le sac rouge"), PRODUCTS)).toMatchObject({ intent: "BUY", items: [{ menuItemId: "sac", quantity: 1 }] });
    expect(keywordAnalysis(c("robe XL pour moi"), PRODUCTS)).toMatchObject({ intent: "BUY", items: [{ menuItemId: "robe", variantId: "v-xl" }] });
    expect(keywordAnalysis(c("pagne vert x2"), PRODUCTS)).toMatchObject({ intent: "BUY", items: [{ menuItemId: "pagne", quantity: 2, choices: ["Vert"] }] });
    expect(keywordAnalysis(c("j'annule mon sac"), PRODUCTS).intent).toBe("CANCEL");
    expect(keywordAnalysis(c("c'est combien le sac rouge ?"), PRODUCTS).intent).toBe("QUESTION");
    expect(keywordAnalysis(c("bonsoir maman 😍"), PRODUCTS)).toMatchObject({ intent: "OTHER", phone: null });
  });

  it("un seul article au live : « je prends » le vise", () => {
    expect(keywordAnalysis(c("je prends"), [PRODUCTS[0]])).toMatchObject({ intent: "BUY", items: [{ menuItemId: "sac" }] });
    expect(keywordAnalysis(c("je prends"), PRODUCTS)).toMatchObject({ intent: "BUY", items: [] });
  });
});

describe("Claude", () => {
  it("réponse vérifiée : articles inconnus retirés, variante et choix contrôlés, numéro normalisé", () => {
    const out = checkAiRows(
      [
        {
          seq: 1,
          intent: "BUY",
          items: [
            { productId: "robe", variantId: "v-xl", choices: [], quantity: 2 },
            { productId: "inventé", variantId: null, choices: [], quantity: 1 },
            { productId: "pagne", variantId: null, choices: ["Rose"], quantity: 0 },
          ],
          phone: "90 12 34 56",
        },
      ],
      [c("…", 1), c("je prends le sac rouge", 2)],
      PRODUCTS,
    );
    expect(out[0]).toEqual({ seq: 1, intent: "BUY", items: [{ menuItemId: "robe", quantity: 2, variantId: "v-xl" }, { menuItemId: "pagne", quantity: 1 }], phone: "+22890123456" });
    // Commentaire oublié par Claude : lu par mots clés.
    expect(out[1]).toMatchObject({ seq: 2, intent: "BUY", items: [{ menuItemId: "sac" }] });
  });

  it("appel de Claude : sortie structurée lue ; en cas d'erreur, mots clés", async () => {
    const reply = { comments: [{ seq: 1, intent: "BUY", items: [{ productId: "sac", variantId: null, choices: [], quantity: 1 }], phone: null }] };
    let body: Record<string, unknown> = {};
    const ok = { beta: { messages: { create: async (b: Record<string, unknown>) => ((body = b), { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reply) }] }) } } };
    const r = await claudeAnalyzer("k", ok as unknown as Anthropic)([c("mwa le rouge")], PRODUCTS);
    expect(r).toEqual({ by: "AI", analyses: [{ seq: 1, intent: "BUY", items: [{ menuItemId: "sac", quantity: 1 }], phone: null }] });
    expect(body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { format: { type: "json_schema" } } });

    const down = { beta: { messages: { create: async () => Promise.reject(new Error("réseau")) } } };
    const r2 = await claudeAnalyzer("k", down as unknown as Anthropic)([c("je prends le sac bleu")], PRODUCTS);
    expect(r2.by).toBe("KEYWORDS");
    expect(r2.analyses[0].items).toEqual([{ menuItemId: "sacb", quantity: 1 }]);
  });
});
