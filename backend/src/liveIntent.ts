// Vente en live, étape 2 : lecture des commentaires d'un live TikTok. Pour chaque commentaire on cherche l'intention
// (achat, annulation, question), les articles et la quantité, et un numéro de téléphone laissé par l'acheteur.
//
// Décision de Rachade (12 déc. 2026, 7 h 01) : l'IA repère l'intention d'achat ; si la personne laisse son numéro, le
// robot WhatsApp la contacte (modèle Meta) ; les autres acheteurs probables vont dans le rapport de fin de live.
//
// Deux lecteurs : par mots clés (toujours disponible, sans frais) et par Claude (si la clé ANTHROPIC_API_KEY est
// posée). Si Claude échoue, on repasse aux mots clés pour ce lot.
import Anthropic from "@anthropic-ai/sdk";
import { normalizePhone } from "./customer.js";
import { checkChoice, joinChoice, type OptionGroup } from "./pricing.js";

export const LIVE_INTENTS = ["BUY", "CANCEL", "QUESTION", "OTHER"] as const;
export type LiveIntent = (typeof LIVE_INTENTS)[number];

export type LiveProduct = {
  id: string;
  name: string;
  price: number;
  variants: { id: string; name: string; price: number }[];
  options: OptionGroup[];
};
export type LiveCommentIn = { seq: number; user: string; nickname: string; text: string };
export type LiveItemGuess = { menuItemId: string; quantity: number; variantId?: string; choices?: string[] };
export type LiveAnalysis = { seq: number; intent: LiveIntent; items: LiveItemGuess[]; phone: string | null };
export type LiveAnalyzer = (comments: LiveCommentIn[], products: LiveProduct[]) => Promise<{ analyses: LiveAnalysis[]; by: "AI" | "KEYWORDS" }>;

// ---------------------------------------------------------------------------------------------------------------
// Mots clés

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9+?]+/g, " ")
    .trim();

const CANCEL = /\b(annule[rz]?|annulation|finalement (non|pas)|je (ne )?prends? plus|je (ne )?veux plus|laisse tomber|plus besoin|change d avis)\b/;
const BUY =
  /(^|\s)(\+ ?\d{1,2}|je (le |la |les )?(prends?|veux|voudrais|commande|reserve|achete)|j (le |la |les )?(achete|prends)|pour moi|moi aussi|moi|reserve[rz]?|commande[rz]?|donne[rz]? moi|envoie[rz]? moi|ajoute[rz]? moi|je suis preneur|preneuse|mwa|i want|me too)(\s|$)/;
const QUESTION = /(\?|\b(combien|prix|c est combien|dispo|disponible|livre[rz]?|livraison|taille|couleur|quand|ou)\b)/;
const WORD_QTY: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };
const STOP = new Set(["avec", "sans", "pour", "les", "des", "une", "aux", "sur", "dans", "the", "and", "par", "petit", "grand", "grande", "petite"]);

// Numéro du Togo dans un commentaire (8 chiffres, avec ou sans +228, espaces ou points entre les chiffres).
export function phoneIn(text: string): string | null {
  const m = text.match(/(?:\+|00)?(?:228[\s.-]*)?[279]\d(?:[\s.-]*\d){6}/);
  return m ? normalizePhone(m[0]) : null;
}

const tokens = (s: string) =>
  norm(s)
    .split(" ")
    .filter((t) => t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t));

// Quantité : « 2 », « x2 », « deux », « +2 ». 1 par défaut. Les chiffres d'un numéro de téléphone ne comptent pas.
export function quantityIn(text: string): number {
  const t = norm(text.replace(/(?:\+|00)?(?:228[\s.-]*)?[279]\d(?:[\s.-]*\d){6}/g, " "));
  const num = t.match(/(?:^|\s)(?:x|\+)?\s?(\d{1,2})(?:\s?x)?(?=\s|$)/);
  if (num) {
    const n = Number(num[1]);
    if (n >= 1 && n <= 50) return n;
  }
  for (const w of t.split(" ")) if (WORD_QTY[w] && w !== "un" && w !== "une") return WORD_QTY[w];
  return 1;
}

// Article cité : nom complet, ou tous ses mots, ou un mot qui n'appartient qu'à lui.
export function productsIn(text: string, products: LiveProduct[]): LiveProduct[] {
  const t = ` ${norm(text)} `;
  const words = new Set(t.trim().split(" "));
  const has = (w: string) => words.has(w) || words.has(`${w}s`) || (w.endsWith("s") && words.has(w.slice(0, -1)));
  const full = products.filter((p) => norm(p.name) && t.includes(` ${norm(p.name)} `));
  if (full.length) return full;
  const allWords = products.filter((p) => {
    const tk = tokens(p.name);
    return tk.length > 0 && tk.every(has);
  });
  if (allWords.length) return allWords;
  const counts = new Map<string, number>();
  for (const p of products) for (const w of new Set(tokens(p.name))) counts.set(w, (counts.get(w) ?? 0) + 1);
  return products.filter((p) => tokens(p.name).some((w) => w.length >= 4 && counts.get(w) === 1 && has(w)));
}

// Variante et choix trouvés dans le commentaire ; une seule variante possible : elle est prise.
function detailsFor(text: string, p: LiveProduct): { variantId?: string; choices?: string[] } | null {
  const t = ` ${norm(text)} `;
  let variantId: string | undefined;
  if (p.variants.length === 1) variantId = p.variants[0].id;
  else if (p.variants.length > 1) {
    const v = p.variants.filter((v) => norm(v.name) && t.includes(` ${norm(v.name)} `));
    if (v.length !== 1) return null;
    variantId = v[0].id;
  }
  const choices: string[] = [];
  for (const g of p.options) {
    const v = g.values.filter((x) => norm(x) && t.includes(` ${norm(x)} `));
    // Question facultative sans réponse dans le commentaire : laissée vide. Plusieurs réponses permises : toutes gardées.
    const picked = checkChoice(g, joinChoice(v));
    if (!picked) return null;
    choices.push(joinChoice(picked));
  }
  return { ...(variantId ? { variantId } : {}), ...(choices.length ? { choices } : {}) };
}

// Expressions fixes, sans quantificateur imbriqué, sur un texte limité à 500 caractères (comme un commentaire TikTok).
const MAX_TEXT = 500;

export function keywordAnalysis(comment: LiveCommentIn, products: LiveProduct[]): LiveAnalysis {
  const c = { ...comment, text: comment.text.slice(0, MAX_TEXT) };
  const t = norm(c.text);
  const phone = phoneIn(c.text);
  if (CANCEL.test(t)) return { seq: c.seq, intent: "CANCEL", items: [], phone };
  const found = productsIn(c.text, products);
  const buyWords = BUY.test(t);
  const question = QUESTION.test(t) && !buyWords;
  // Un seul article au live : « je prends » suffit.
  const cited = found.length ? found : buyWords && products.length === 1 ? products : [];
  const qty = quantityIn(c.text);
  const items: LiveItemGuess[] = [];
  for (const p of cited.slice(0, 3)) {
    const d = detailsFor(c.text, p);
    items.push({ menuItemId: p.id, quantity: cited.length === 1 ? qty : 1, ...(d ?? {}) });
  }
  const intent: LiveIntent = question ? "QUESTION" : buyWords || (found.length > 0 && !t.includes("?")) ? "BUY" : "OTHER";
  return { seq: c.seq, intent, items: intent === "BUY" ? items : [], phone };
}

export const keywordAnalyzer: LiveAnalyzer = async (comments, products) => ({ analyses: comments.map((c) => keywordAnalysis(c, products)), by: "KEYWORDS" });

// ---------------------------------------------------------------------------------------------------------------
// Claude

const MODEL = "claude-opus-5-5";
const SYSTEM = `Tu lis les commentaires d'un live TikTok de vente d'un commerce de Lomé (Togo). Les clients écrivent en français, parfois avec des fautes, de l'argot togolais, de l'éwé ou de l'anglais.
Pour chaque commentaire, donne :
- intent : BUY si la personne veut acheter ou réserver un article (« je prends », « moi », « +1 », « 2 pour moi », un nom d'article seul), CANCEL si elle annule ou ne veut plus, QUESTION si elle pose une question (prix, taille, livraison) sans acheter, OTHER sinon (salutations, émojis, discussions).
- items : seulement pour BUY, les articles de la liste fournie qu'elle veut, avec productId exact, variantId exact si une variante est claire (sinon null), choices (valeurs exactes des options dans l'ordre des options, vide si aucune ou pas claire ; option facultative sans réponse : chaîne vide ; option « plusieurs » : valeurs séparées par « , ») et quantity (1 par défaut). N'invente jamais un article absent de la liste. S'il n'y a qu'un article dans la liste, un « je prends » vise cet article.
- phone : le numéro de téléphone du Togo écrit dans le commentaire (8 chiffres, avec ou sans +228), sinon null.
Réponds pour chaque commentaire reçu, avec son seq.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["comments"],
  properties: {
    comments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["seq", "intent", "items", "phone"],
        properties: {
          seq: { type: "integer" },
          intent: { type: "string", enum: [...LIVE_INTENTS] },
          items: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["productId", "variantId", "choices", "quantity"],
              properties: {
                productId: { type: "string" },
                variantId: { anyOf: [{ type: "string" }, { type: "null" }] },
                choices: { type: "array", items: { type: "string" } },
                quantity: { type: "integer" },
              },
            },
          },
          phone: { anyOf: [{ type: "string" }, { type: "null" }] },
        },
      },
    },
  },
} as const;

type AiRow = { seq: number; intent: LiveIntent; items: { productId: string; variantId: string | null; choices: string[]; quantity: number }[]; phone: string | null };

// Réponse de Claude vérifiée : articles, variantes et choix de la liste seulement, numéro du Togo valide.
export function checkAiRows(rows: AiRow[], comments: LiveCommentIn[], products: LiveProduct[]): LiveAnalysis[] {
  return comments.map((c) => {
    const r = rows.find((x) => x.seq === c.seq);
    if (!r || !LIVE_INTENTS.includes(r.intent)) return keywordAnalysis(c, products);
    const items: LiveItemGuess[] = [];
    for (const it of r.intent === "BUY" ? r.items : []) {
      const p = products.find((x) => x.id === it.productId);
      if (!p) continue;
      const variantId = it.variantId && p.variants.some((v) => v.id === it.variantId) ? it.variantId : p.variants.length === 1 ? p.variants[0].id : undefined;
      const choices = p.options.length && it.choices.length === p.options.length && p.options.every((g, i) => checkChoice(g, it.choices[i])) ? it.choices : undefined;
      items.push({ menuItemId: p.id, quantity: Math.min(50, Math.max(1, Math.round(it.quantity) || 1)), ...(variantId ? { variantId } : {}), ...(choices ? { choices } : {}) });
    }
    return { seq: c.seq, intent: r.intent, items, phone: (r.phone && normalizePhone(r.phone)) || phoneIn(c.text) };
  });
}

export function claudeAnalyzer(apiKey: string, client: Anthropic = new Anthropic({ apiKey })): LiveAnalyzer {
  return async (comments, products) => {
    if (!comments.length) return { analyses: [], by: "AI" };
    const list = products.map((p) => ({
      productId: p.id,
      nom: p.name,
      prix: p.price,
      variantes: p.variants.map((v) => ({ variantId: v.id, nom: v.name })),
      options: p.options.map((g) => ({ nom: g.name, valeurs: g.values, ...(g.optional ? { facultatif: true } : {}), ...(g.multiple ? { plusieurs: true } : {}) })),
    }));
    const text = `Articles du live :\n${JSON.stringify(list)}\n\nCommentaires :\n${JSON.stringify(comments.map((c) => ({ seq: c.seq, pseudo: c.user, texte: c.text })))}`;
    try {
      const msg = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
        system: SYSTEM,
        messages: [{ role: "user", content: text }],
      });
      if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") throw new Error(`Claude : ${msg.stop_reason}`);
      const block = msg.content.find((b) => b.type === "text");
      const parsed = JSON.parse(block && block.type === "text" ? block.text : "{}") as { comments?: AiRow[] };
      return { analyses: checkAiRows(parsed.comments ?? [], comments, products), by: "AI" };
    } catch (e) {
      console.error("vente en live : lecture par Claude impossible, mots clés à la place", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
      return keywordAnalyzer(comments, products);
    }
  };
}
