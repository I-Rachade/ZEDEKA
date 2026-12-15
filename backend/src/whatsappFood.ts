// Commande de repas dans la conversation WhatsApp (robot Bird). Le client choisit un restaurant, une rubrique, un
// plat (avec sa photo, son nom et son prix), ses choix et suppléments, la quantité ; puis il envoie sa position et son
// prénom, voit le récapitulatif et confirme. Le robot crée alors la commande Zedeka, payée à la livraison (le lien de
// paiement Mixx by Yas n'est pas encore branché), comme une commande passée dans l'appli.
//
// Seuls les commerces dont l'équipe a allumé « Commande WhatsApp » (fiche du commerce, après l'accord écrit du
// restaurant pour montrer ses plats et ses photos) apparaissent. Sans aucun commerce allumé, le robot garde l'ancien
// parcours : le client écrit le restaurant et le plat, l'équipe crée la commande.
//
// Ce fichier ne fait que la logique : la carte, le prix de la livraison et la création de la commande viennent de
// `FoodCatalog` (src/whatsappCatalog.ts en production, un faux catalogue dans les tests).

import type { LatLng, Reply } from "./whatsappBot.js";
import { joinChoice, splitChoice, type OptionGroup } from "./pricing.js";

export type CatRestaurant = { id: string; slug: string; name: string; minOrder: number; delay: string };
export type CatItem = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  category: string;
  imageUrl: string | null;
  variants: { id: string; name: string; price: number }[];
  addons: { id: string; name: string; price: number; group: string | null }[];
  requiredGroups: string[];
  // Nombre de choix permis par rubrique de suppléments (ex. Accompagnements : au moins 2, au plus 6), comme pricing.ts.
  choiceLimits?: { group: string; min: number; max: number | null }[];
  options: OptionGroup[];
};
export type PlaceInput = {
  restaurantSlug: string;
  customerName: string;
  customerPhone: string;
  drop: LatLng;
  note: string;
  items: { menuItemId: string; quantity: number; variantId?: string; addonIds?: string[]; choices?: string[] }[];
  liveCode?: string; // panier d'une vente en live (src/liveSale.ts) : la commande lui est rattachée
};
export type Placed = { code: string; total: number; trackUrl: string } | { error: string };

export type FoodCatalog = {
  restaurants: (now: Date) => Promise<CatRestaurant[]>; // commerces ouverts, avec la commande WhatsApp allumée
  menu: (restaurantId: string) => Promise<CatItem[]>; // plats disponibles à la livraison
  quote: (restaurantId: string, drop: LatLng) => Promise<{ km: number | null; fee: number }>;
  place: (input: PlaceInput) => Promise<Placed>;
  // Vente en live : panier préparé par le commerce pendant son live, retrouvé par son code (ZK1234).
  liveCart?: (code: string, now: Date) => Promise<LiveCartFound | { error: string } | null>;
  // Panier du live de cet acheteur, à qui le robot a déjà écrit (numéro laissé pendant le live).
  liveCartByPhone?: (phone: string, now: Date) => Promise<LiveCartFound | null>;
};
export type LiveCartFound = { code: string; restaurant: CatRestaurant; lines: FoodLine[] };

// Plat en cours de choix, et ses questions restantes.
type Question =
  | { kind: "variant" }
  | { kind: "group"; group: string }
  | { kind: "limited"; group: string; taken: number } // rubrique avec un nombre de choix (min, max)
  | { kind: "option"; index: number }
  | { kind: "extras"; asked: number };
export type FoodLine = {
  menuItemId: string;
  name: string;
  quantity: number;
  unit: number; // prix unitaire affiché (le prix exact est recalculé à la création de la commande)
  variantId?: string;
  addonIds: string[];
  choices: string[];
  label: string; // variante, choix et suppléments, pour le récapitulatif
};
type Draft = Omit<FoodLine, "quantity"> & { queue: Question[] };
export type FoodState = {
  restaurant: CatRestaurant | null;
  category: string | null;
  page: number;
  draft: Draft | null;
  cart: FoodLine[];
  name: string | null;
  quote: { km: number | null; fee: number } | null;
  viewing: string | null; // plat montré (fiche avec photo)
  liveCode?: string | null; // panier d'une vente en live (code ZK…), repris dans la conversation
};
export const NEW_FOOD: FoodState = { restaurant: null, category: null, page: 0, draft: null, cart: [], name: null, quote: null, viewing: null, liveCode: null };

export type FoodStep = "FOOD_RESTO" | "FOOD_CAT" | "FOOD_ITEM" | "FOOD_VIEW" | "FOOD_ASK" | "FOOD_QTY" | "FOOD_CART" | "FOOD_DROP" | "FOOD_NAME" | "FOOD_CONFIRM";
export const FOOD_STEPS: readonly string[] = ["FOOD_RESTO", "FOOD_CAT", "FOOD_ITEM", "FOOD_VIEW", "FOOD_ASK", "FOOD_QTY", "FOOD_CART", "FOOD_DROP", "FOOD_NAME", "FOOD_CONFIRM"];

// Ce que le robot reçoit (un sous-ensemble de Inbound de whatsappBot.ts).
export type FoodInbound = { type: "text"; text: string; point: LatLng | null } | { type: "location"; point: LatLng } | { type: "choice"; slug: string; text: string };

export type FoodOutcome = {
  step: FoodStep | "DONE";
  food: FoodState;
  replies: Reply[];
  drop?: LatLng | null;
  done?: "placed" | "handoff"; // placed : commande créée ; handoff : l'équipe reprend
  handoffReason?: string;
  miss?: boolean; // réponse non comprise
};

// Brouillons de textes (à faire valider par Rachade avant d'allumer le robot pour tous).
export const FOOD_TEXTS = {
  pickResto: "Choisis ton restaurant 👇",
  pickCategory: "Que veux-tu manger ? Choisis une rubrique 👇",
  pickItem: "Choisis ton plat 👇",
  noResto: "Aucun restaurant ne prend de commande WhatsApp pour le moment.",
  notUnderstood: "Je n'ai pas compris. Choisis dans la liste, ou écris le numéro de la ligne.",
  qty: "Combien en veux-tu ? Touche un bouton, ou écris le nombre.",
  added: "Ajouté au panier ✅",
  cartEmpty: "Ton panier est vide.",
  askDrop: "Où faut-il livrer ? Envoie ta position.",
  askName: "À quel nom est la commande ? Écris ton prénom.",
  payment: "Paiement à la livraison, en espèces, au livreur.",
  terms: "En confirmant, tu acceptes nos conditions : zedeka.poinderecharge.com/conditions",
  placed: "Merci ! Ta commande est envoyée au restaurant.",
  failed: "Je n'ai pas pu envoyer ta commande.",
  feeUnknown: "frais de livraison à confirmer",
  toTeam: "Notre équipe te répond ici très vite.",
  cancelled: "Commande annulée. Écris REPAS pour recommencer.",
};

const ROWS = 10; // lignes au plus dans une liste WhatsApp
const MAX_EXTRAS = 5;
const MAX_QTY = 20;

const fmt = (n: number) => `${n.toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ")} F`;
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

type Row = { slug: string; text: string; description?: string };

// Liste WhatsApp : titres uniques (24 caractères), descriptions de 72 caractères au plus.
function list(text: string, button: string, title: string, rows: Row[]): Reply {
  const seen = new Set<string>();
  const clean = rows.slice(0, ROWS).map((r) => {
    let t = cut(r.text.trim() || "—", 24);
    for (let i = 2; seen.has(t); i++) t = cut(`${cut(r.text, 20)} ${i}`, 24);
    seen.add(t);
    return { slug: r.slug, text: t, ...(r.description ? { description: cut(r.description, 72) } : {}) };
  });
  return { text, list: { button: cut(button, 20), sections: [{ title: cut(title, 24), rows: clean }] } };
}

// Page d'une liste longue : 9 lignes et « Voir plus » (puis on revient au début).
function paged<T>(all: T[], page: number, extra: number): { items: T[]; more: boolean; page: number } {
  const room = ROWS - extra;
  if (all.length <= room) return { items: all, more: false, page: 0 };
  const per = room - 1;
  const pages = Math.ceil(all.length / per);
  const p = page % pages;
  return { items: all.slice(p * per, p * per + per), more: true, page: p };
}

// Ligne choisie : bouton touché (slug), numéro écrit, ou texte proche du titre.
function picked(msg: FoodInbound, rows: Row[]): Row | null {
  if (msg.type === "choice") return rows.find((r) => r.slug === msg.slug) ?? null;
  if (msg.type !== "text") return null;
  const t = msg.text.trim();
  if (/^\d{1,2}$/.test(t)) return rows[Number(t) - 1] ?? null;
  const n = norm(t);
  if (!n) return null;
  return rows.find((r) => norm(r.text) === n) ?? rows.find((r) => n.length >= 3 && norm(r.text).includes(n)) ?? null;
}

const categoriesOf = (menu: CatItem[]) => [...new Set(menu.map((i) => i.category))];

// ---------------------------------------------------------------------------------------------------------------
// Écrans (chaque fonction renvoie l'étape et le message qui la montre).

async function showRestaurants(food: FoodState, catalog: FoodCatalog, now: Date, before: Reply[] = []): Promise<FoodOutcome> {
  const all = await catalog.restaurants(now);
  if (!all.length) return { step: "DONE", food, replies: before, done: "handoff", handoffReason: "Aucun restaurant WhatsApp ouvert" };
  const pg = paged(all, food.page, 0);
  food.page = pg.page;
  const rows: Row[] = pg.items.map((r) => ({ slug: `resto:${r.id}`, text: r.name, description: `Livraison ${r.delay}${r.minOrder ? ` · minimum ${fmt(r.minOrder)}` : ""}` }));
  if (pg.more) rows.push({ slug: "more", text: "Voir plus ▸" });
  return { step: "FOOD_RESTO", food, replies: [...before, list(FOOD_TEXTS.pickResto, "Restaurants", "Restaurants ouverts", rows)] };
}

function restaurantRows(all: CatRestaurant[], page: number): Row[] {
  const pg = paged(all, page, 0);
  const rows: Row[] = pg.items.map((r) => ({ slug: `resto:${r.id}`, text: r.name }));
  if (pg.more) rows.push({ slug: "more", text: "Voir plus ▸" });
  return rows;
}

async function showCategories(food: FoodState, menu: CatItem[]): Promise<FoodOutcome> {
  const cats = categoriesOf(menu);
  const back = food.cart.length ? 0 : 1;
  const pg = paged(cats, food.page, back);
  food.page = pg.page;
  const rows: Row[] = pg.items.map((c) => {
    const n = menu.filter((i) => i.category === c).length;
    return { slug: `cat:${c}`, text: c, description: `${n} choix` };
  });
  if (pg.more) rows.push({ slug: "more", text: "Voir plus ▸" });
  if (back) rows.push({ slug: "back:resto", text: "◂ Autre restaurant" });
  return { step: "FOOD_CAT", food, replies: [list(`${food.restaurant!.name}\n${FOOD_TEXTS.pickCategory}`, "Rubriques", "La carte", rows)] };
}

function categoryRows(food: FoodState, menu: CatItem[]): Row[] {
  const cats = categoriesOf(menu);
  const back = food.cart.length ? 0 : 1;
  const pg = paged(cats, food.page, back);
  const rows: Row[] = pg.items.map((c) => ({ slug: `cat:${c}`, text: c }));
  if (pg.more) rows.push({ slug: "more", text: "Voir plus ▸" });
  if (back) rows.push({ slug: "back:resto", text: "◂ Autre restaurant" });
  return rows;
}

// Plats de la rubrique choisie (ou de toute la carte si elle tient en une liste).
function itemsShown(food: FoodState, menu: CatItem[]) {
  return food.category ? menu.filter((i) => i.category === food.category) : menu;
}
function itemRows(food: FoodState, menu: CatItem[]): Row[] {
  const back = food.category || !food.cart.length ? 1 : 0;
  const pg = paged(itemsShown(food, menu), food.page, back);
  const rows: Row[] = pg.items.map((i) => ({ slug: `item:${i.id}`, text: i.name, description: [fmt(i.variants.length ? Math.min(...i.variants.map((v) => v.price)) : i.price), i.description].filter(Boolean).join(" · ") }));
  if (pg.more) rows.push({ slug: "more", text: "Voir plus ▸" });
  if (food.category) rows.push({ slug: "back:cat", text: "◂ Autres rubriques" });
  else if (!food.cart.length) rows.push({ slug: "back:resto", text: "◂ Autre restaurant" });
  return rows;
}
function showItems(food: FoodState, menu: CatItem[]): FoodOutcome {
  food.page = paged(itemsShown(food, menu), food.page, food.category || !food.cart.length ? 1 : 0).page;
  const title = food.category ?? food.restaurant!.name;
  return { step: "FOOD_ITEM", food, replies: [list(FOOD_TEXTS.pickItem, "Les plats", title, itemRows(food, menu))] };
}

// Carte d'un restaurant : les rubriques s'il y a plus d'une liste de plats, sinon les plats directement.
function showMenu(food: FoodState, menu: CatItem[]): Promise<FoodOutcome> | FoodOutcome {
  food.page = 0;
  food.category = null;
  if (menu.length > ROWS - 1 && categoriesOf(menu).length > 1) return showCategories(food, menu);
  return showItems(food, menu);
}

// Fiche du plat : photo (si le restaurant a donné son accord, voir l'en-tête du fichier), nom, prix et description.
function showItem(food: FoodState, item: CatItem): FoodOutcome {
  const price = item.variants.length ? `dès ${fmt(Math.min(...item.variants.map((v) => v.price)))}` : fmt(item.price);
  const body = [`*${item.name}*`, price, item.description ? cut(item.description, 400) : ""].filter(Boolean).join("\n");
  const reply: Reply = {
    text: body,
    buttons: [
      { slug: `add:${item.id}`, text: "Ajouter" },
      { slug: "back:items", text: "Autre plat" },
    ],
    ...(item.imageUrl ? { image: item.imageUrl } : {}),
  };
  food.draft = null;
  food.viewing = item.id;
  return { step: "FOOD_VIEW", food, replies: [reply] };
}

function startDraft(item: CatItem): Draft {
  const queue: Question[] = [];
  if (item.variants.length) queue.push({ kind: "variant" });
  for (const g of item.requiredGroups) if (item.addons.some((a) => (a.group ?? "").trim() === g)) queue.push({ kind: "group", group: g });
  for (const l of limitedGroups(item)) queue.push({ kind: "limited", group: l.group, taken: 0 });
  item.options.forEach((o, index) => {
    if (o.values.length) queue.push({ kind: "option", index });
  });
  if (extrasOf(item, []).length) queue.push({ kind: "extras", asked: 0 });
  return { menuItemId: item.id, name: item.name, unit: item.price, addonIds: [], choices: [], label: "", queue };
}

// Rubriques avec un nombre de choix fixé par le restaurant (hors rubriques obligatoires, qui en prennent un seul).
// Audit du 15 décembre 2026 : le robot ignorait ces limites, la commande était ensuite refusée par le serveur.
const limitedGroups = (item: CatItem) =>
  (item.choiceLimits ?? []).filter((l) => !item.requiredGroups.includes(l.group) && item.addons.some((a) => (a.group ?? "").trim() === l.group));
const inGroup = (item: CatItem, group: string, taken: string[]) => item.addons.filter((a) => (a.group ?? "").trim() === group && !taken.includes(a.id));
const limitOf = (item: CatItem, group: string) => (item.choiceLimits ?? []).find((l) => l.group === group) ?? { group, min: 0, max: null };
const rangeText = (min: number, max: number | null) => (min && max ? (min === max ? `${min}` : `${min} à ${max}`) : min ? `au moins ${min}` : `au plus ${max}`);

// Suppléments libres : ni rubrique obligatoire, ni rubrique avec un nombre de choix.
const extrasOf = (item: CatItem, taken: string[]) => {
  const limited = limitedGroups(item).map((l) => l.group);
  return item.addons.filter((a) => !item.requiredGroups.includes((a.group ?? "").trim()) && !limited.includes((a.group ?? "").trim()) && !taken.includes(a.id));
};

function questionRows(item: CatItem, d: Draft): { text: string; rows: Row[] } {
  const q = d.queue[0];
  if (q.kind === "variant") return { text: `${item.name} : quelle formule ?`, rows: item.variants.map((v) => ({ slug: `var:${v.id}`, text: v.name, description: fmt(v.price) })) };
  if (q.kind === "group")
    return {
      text: `${item.name} : choisis ${q.group.toLowerCase()}`,
      rows: item.addons.filter((a) => (a.group ?? "").trim() === q.group).map((a) => ({ slug: `addon:${a.id}`, text: a.name, ...(a.price ? { description: `+ ${fmt(a.price)}` } : {}) })),
    };
  if (q.kind === "limited") {
    const { min, max } = limitOf(item, q.group);
    const rows: Row[] = q.taken >= min ? [{ slug: "limited:done", text: q.taken ? "C'est tout" : "Rien, merci" }] : [];
    for (const a of inGroup(item, q.group, d.addonIds).slice(0, ROWS - rows.length)) rows.push({ slug: `addon:${a.id}`, text: a.name, ...(a.price ? { description: `+ ${fmt(a.price)}` } : {}) });
    const left = q.taken < min ? ` (encore ${min - q.taken})` : "";
    return { text: `${item.name} : ${q.group.toLowerCase()}, ${rangeText(min, max)} choix${left}`, rows };
  }
  if (q.kind === "option") {
    const o = item.options[q.index];
    // Question facultative, ou plusieurs réponses déjà données : le client peut s'arrêter là.
    const taken = splitChoice(d.choices[q.index]);
    const rows: Row[] = o.optional || taken.length ? [{ slug: "opt:done", text: taken.length ? "C'est tout" : "Rien, merci" }] : [];
    o.values.forEach((v, i) => {
      if (!taken.includes(v) && rows.length < ROWS) rows.push({ slug: `opt:${i}`, text: v });
    });
    const how = o.multiple ? (o.max ? ` (${o.max} au plus)` : " (plusieurs possibles)") : "";
    return { text: `${item.name} : ${o.name.toLowerCase()}${how} ?`, rows };
  }
  const rows: Row[] = [{ slug: "extras:none", text: q.asked ? "C'est tout" : "Rien, merci" }];
  for (const a of extrasOf(item, d.addonIds).slice(0, ROWS - 1)) rows.push({ slug: `addon:${a.id}`, text: a.name, description: a.price ? `+ ${fmt(a.price)}` : "offert" });
  return { text: q.asked ? "Un autre supplément ?" : `Un supplément avec ${item.name} ?`, rows };
}

function askNext(food: FoodState, item: CatItem): FoodOutcome {
  const d = food.draft!;
  if (!d.queue.length) return { step: "FOOD_QTY", food, replies: [{ text: `${d.name}${d.label ? ` (${d.label})` : ""} : ${fmt(d.unit)}.\n${FOOD_TEXTS.qty}`, buttons: ["1", "2", "3"].map((n) => ({ slug: `qty:${n}`, text: n })) }] };
  const { text, rows } = questionRows(item, d);
  return { step: "FOOD_ASK", food, replies: [list(text, "Choisir", cut(item.name, 24), rows)] };
}

const subtotalOf = (cart: FoodLine[]) => cart.reduce((s, l) => s + l.unit * l.quantity, 0);
const cartLines = (cart: FoodLine[]) => cart.map((l) => `• ${l.quantity} × ${l.name}${l.label ? ` (${l.label})` : ""} : ${fmt(l.unit * l.quantity)}`).join("\n");

function showCart(food: FoodState, before = ""): FoodOutcome {
  if (!food.cart.length) {
    return { step: "FOOD_CART", food, replies: [{ text: FOOD_TEXTS.cartEmpty, buttons: [{ slug: "cart:more", text: "Ajouter un plat" }] }] };
  }
  const text = [before, `Ton panier chez ${food.restaurant!.name} :`, cartLines(food.cart), `Sous-total : ${fmt(subtotalOf(food.cart))}`].filter(Boolean).join("\n");
  return {
    step: "FOOD_CART",
    food,
    replies: [
      {
        text,
        buttons: [
          { slug: "cart:more", text: "Ajouter un plat" },
          { slug: "cart:order", text: "Commander" },
          { slug: "cart:clear", text: "Vider le panier" },
        ],
      },
    ],
  };
}

// Panier du live d'un marchand de colis (src/liveMerchant.ts) : pas de carte à parcourir, le panier ne change pas.
const fromMerchant = (food: FoodState) => !!food.restaurant?.id.startsWith("merchant:");

// Prix de la livraison inconnu (calcul en échec) : jamais « 0 F », mais « à confirmer » (audit du 15 décembre 2026).
// Le prix exact est calculé par le serveur à la création de la commande et donné dans le message de confirmation.
function showRecap(food: FoodState): FoodOutcome {
  const sub = subtotalOf(food.cart);
  const quote = food.quote;
  const km = quote?.km;
  const lines = [
    `Récapitulatif, au nom de ${food.name} :`,
    `${food.restaurant!.name}`,
    cartLines(food.cart),
    `Sous-total : ${fmt(sub)}`,
    quote ? `Livraison${km != null ? ` (environ ${km.toLocaleString("fr-FR")} km)` : ""} : ${fmt(quote.fee)}` : `Livraison : ${FOOD_TEXTS.feeUnknown}`,
    quote ? `*Total : ${fmt(sub + quote.fee)}*` : `*Total : ${fmt(sub)} + livraison (${FOOD_TEXTS.feeUnknown})*`,
    FOOD_TEXTS.payment,
    FOOD_TEXTS.terms,
  ];
  return {
    step: "FOOD_CONFIRM",
    food,
    replies: [
      {
        text: lines.join("\n"),
        buttons: [
          { slug: "confirm:yes", text: "Confirmer" },
          ...(fromMerchant(food) ? [] : [{ slug: "confirm:edit", text: "Modifier" }]),
          { slug: "confirm:cancel", text: "Annuler" },
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------

// Début d'une commande de repas : la liste des restaurants (ou rien si aucun n'est allumé : l'appelant reprend
// l'ancien parcours).
export async function foodStart(catalog: FoodCatalog, now: Date, before: Reply[]): Promise<FoodOutcome | null> {
  const food: FoodState = { ...NEW_FOOD, cart: [] };
  const all = await catalog.restaurants(now).catch(() => []);
  if (!all.length) return null;
  return showRestaurants(food, { ...catalog, restaurants: async () => all }, now, before);
}

// Code d'un panier de vente en live dans le message du client (« ZK4821 », « zk 4821 »), ou null.
export function liveCodeOf(text: string): string | null {
  const m = /(?:^|[^A-Za-z0-9])ZK\s?-?(\d{4})(?![0-9])/i.exec(text);
  return m ? `ZK${m[1]}` : null;
}

export const LIVE_TEXTS = {
  unknown: (code: string) => `Je ne trouve pas le panier ${code}. Vérifie le code donné pendant le live, ou écris REPAS pour commander autrement.`,
  found: (name: string) => `Bonjour ! Voici ton panier du live de *${name}* :`,
  placedMerchant: "Merci ! Ta commande est envoyée au vendeur. Un livreur Zedeka la récupère et te la livre.",
};

// Panier d'une vente en live : le client écrit le code donné pendant le live, le robot reprend le panier et demande
// tout de suite la position de livraison. Sans le module (catalogue sans liveCart), null : le parcours normal continue.
export async function liveStart(catalog: FoodCatalog, code: string, now: Date): Promise<FoodOutcome | null> {
  if (!catalog.liveCart) return null;
  const found = await catalog.liveCart(code, now).catch(() => null);
  if (!found) return { step: "DONE", food: { ...NEW_FOOD, cart: [] }, replies: [{ text: LIVE_TEXTS.unknown(code) }] };
  if ("error" in found) return { step: "DONE", food: { ...NEW_FOOD, cart: [] }, replies: [{ text: found.error }] };
  return liveCartOutcome(found);
}

// Panier repris : récapitulatif et demande de la position de livraison.
export function liveCartOutcome(found: LiveCartFound): FoodOutcome {
  const food: FoodState = { ...NEW_FOOD, restaurant: found.restaurant, cart: found.lines, liveCode: found.code };
  const lines = found.lines.map((l) => `• ${l.quantity} × ${l.name}${l.label ? ` (${l.label})` : ""} : ${fmt(l.unit * l.quantity)}`);
  return {
    step: "FOOD_DROP",
    food,
    replies: [{ text: [LIVE_TEXTS.found(found.restaurant.name), ...lines, `Articles : ${fmt(subtotalOf(found.lines))} (livraison en plus)`, "", `${FOOD_TEXTS.askDrop} ${HOW_TO_SEND}`].join("\n") }],
  };
}

export type FoodContext = { phone: string; keyword: string | null; drop: LatLng | null; profileName?: string | null };

// Étape suivante d'une commande de repas.
export async function foodStep(step: FoodStep, prev: FoodState, msg: FoodInbound, now: Date, catalog: FoodCatalog, ctx: FoodContext): Promise<FoodOutcome> {
  const food: FoodState = { ...prev, cart: [...prev.cart], draft: prev.draft ? { ...prev.draft, queue: [...prev.draft.queue], addonIds: [...prev.draft.addonIds], choices: [...prev.draft.choices] } : null };
  const miss = (out: FoodOutcome): FoodOutcome => ({ ...out, miss: true, replies: [{ text: FOOD_TEXTS.notUnderstood }, ...out.replies] });
  const menu = food.restaurant ? await catalog.menu(food.restaurant.id) : [];
  const itemOf = (id: string) => menu.find((i) => i.id === id);

  switch (step) {
    case "FOOD_RESTO": {
      const all = await catalog.restaurants(now);
      const row = picked(msg, restaurantRows(all, food.page));
      if (row?.slug === "more") {
        food.page += 1;
        return showRestaurants(food, catalog, now);
      }
      const r = row && all.find((x) => `resto:${x.id}` === row.slug);
      if (!r) return miss(await showRestaurants(food, catalog, now));
      food.restaurant = r;
      food.cart = [];
      const m = await catalog.menu(r.id);
      if (!m.length) {
        food.restaurant = null;
        return showRestaurants(food, catalog, now, [{ text: `${r.name} n'a pas de plat disponible pour le moment.` }]);
      }
      return showMenu(food, m);
    }
    case "FOOD_CAT": {
      const row = picked(msg, categoryRows(food, menu));
      if (row?.slug === "more") {
        food.page += 1;
        return showCategories(food, menu);
      }
      if (row?.slug === "back:resto") {
        food.page = 0;
        food.restaurant = null;
        return showRestaurants(food, catalog, now);
      }
      if (!row) return miss(await showCategories(food, menu));
      food.category = row.slug.slice(4);
      food.page = 0;
      return showItems(food, menu);
    }
    case "FOOD_ITEM": {
      const row = picked(msg, itemRows(food, menu));
      if (row?.slug === "more") {
        food.page += 1;
        return showItems(food, menu);
      }
      if (row?.slug === "back:cat") {
        food.page = 0;
        food.category = null;
        return showCategories(food, menu);
      }
      if (row?.slug === "back:resto") {
        food.page = 0;
        food.restaurant = null;
        return showRestaurants(food, catalog, now);
      }
      const item = row && itemOf(row.slug.slice(5));
      if (!item) return miss(showItems(food, menu));
      return showItem(food, item);
    }
    case "FOOD_VIEW": {
      const t = msg.type === "text" ? norm(msg.text) : "";
      const add = (msg.type === "choice" && msg.slug.startsWith("add:")) || ["ajouter", "oui", "1"].includes(t);
      const back = (msg.type === "choice" && msg.slug === "back:items") || ["autre plat", "non", "2"].includes(t);
      if (back) return showItems(food, menu);
      const id = msg.type === "choice" && msg.slug.startsWith("add:") ? msg.slug.slice(4) : food.viewing;
      const item = add && id ? itemOf(id) : undefined;
      if (!add) return miss(showItems(food, menu));
      if (!item) return showItems(food, menu);
      food.draft = startDraft(item);
      return askNext(food, item);
    }
    case "FOOD_ASK": {
      const d = food.draft;
      const item = d && itemOf(d.menuItemId);
      if (!d || !item || !d.queue.length) return showItems(food, menu);
      const { rows } = questionRows(item, d);
      const row = picked(msg, rows);
      if (!row) return miss(askNext(food, item));
      const q = d.queue[0];
      if (q.kind === "variant") {
        const v = item.variants.find((x) => `var:${x.id}` === row.slug)!;
        d.variantId = v.id;
        d.unit = v.price + d.addonIds.reduce((s, id) => s + (item.addons.find((a) => a.id === id)?.price ?? 0), 0);
        d.label = [v.name, d.label].filter(Boolean).join(" · ");
        d.queue.shift();
      } else if (q.kind === "limited") {
        if (row.slug === "limited:done") d.queue.shift();
        else {
          const a = item.addons.find((x) => `addon:${x.id}` === row.slug)!;
          d.addonIds.push(a.id);
          d.unit += a.price;
          d.label = [d.label, a.name].filter(Boolean).join(" · ");
          const taken = q.taken + 1;
          const { max } = limitOf(item, q.group);
          // Maximum atteint, ou plus rien à choisir dans la rubrique : question suivante.
          if ((max !== null && taken >= max) || !inGroup(item, q.group, d.addonIds).length) d.queue.shift();
          else d.queue[0] = { kind: "limited", group: q.group, taken };
        }
      } else if (q.kind === "group" || (q.kind === "extras" && row.slug.startsWith("addon:"))) {
        const a = item.addons.find((x) => `addon:${x.id}` === row.slug)!;
        d.addonIds.push(a.id);
        d.unit += a.price;
        d.label = [d.label, a.name].filter(Boolean).join(" · ");
        if (q.kind === "group") d.queue.shift();
        else if (q.asked + 1 >= MAX_EXTRAS || !extrasOf(item, d.addonIds).length) d.queue.shift();
        else d.queue[0] = { kind: "extras", asked: q.asked + 1 };
      } else if (q.kind === "option") {
        const o = item.options[q.index];
        if (row.slug === "opt:done") d.queue.shift();
        else {
          const value = o.values[Number(row.slug.slice(4))];
          const taken = [...splitChoice(d.choices[q.index]), value];
          d.choices[q.index] = joinChoice(taken);
          d.label = [d.label, value].filter(Boolean).join(" · ");
          // Un seul choix, maximum atteint ou plus rien à proposer : question suivante.
          if (!o.multiple || (o.max && taken.length >= o.max) || taken.length >= o.values.length) d.queue.shift();
        }
      } else {
        d.queue.shift(); // « Rien, merci » / « C'est tout »
      }
      return askNext(food, item);
    }
    case "FOOD_QTY": {
      const d = food.draft;
      if (!d) return showItems(food, menu);
      const raw = msg.type === "choice" ? msg.slug.replace(/^qty:/, "") : msg.type === "text" ? msg.text.trim() : "";
      const n = /^\d{1,2}$/.test(raw) ? Number(raw) : 0;
      const item = itemOf(d.menuItemId);
      if (!item) return showItems(food, menu);
      if (n < 1 || n > MAX_QTY) return miss(askNext(food, item));
      const { queue: _q, ...line } = d;
      food.cart.push({ ...line, quantity: n, choices: item.options.map((_, i) => d.choices[i] ?? "") });
      food.draft = null;
      return showCart(food, FOOD_TEXTS.added);
    }
    case "FOOD_CART": {
      const slug = msg.type === "choice" ? msg.slug : "";
      const t = msg.type === "text" ? norm(msg.text) : "";
      if (slug === "cart:more" || t === "ajouter" || t === "ajouter un plat") return showMenu(food, menu);
      if (slug === "cart:clear" || t === "vider" || t === "vider le panier") {
        food.cart = [];
        return showMenu(food, menu);
      }
      if (slug === "cart:order" || t === "commander") {
        if (!food.cart.length) return showMenu(food, menu);
        const sub = subtotalOf(food.cart);
        if (food.restaurant && sub < food.restaurant.minOrder) return showCart(food, `Le minimum chez ${food.restaurant.name} est de ${fmt(food.restaurant.minOrder)} (hors livraison).`);
        return { step: "FOOD_DROP", food, replies: [{ text: `${FOOD_TEXTS.askDrop} ${HOW_TO_SEND}` }] };
      }
      return miss(showCart(food));
    }
    case "FOOD_DROP": {
      const p = msg.type === "location" ? msg.point : msg.type === "text" ? msg.point : null;
      if (!p) return { step: "FOOD_DROP", food, replies: [{ text: `Je n'ai pas trouvé de position dans ton message. ${HOW_TO_SEND}` }], miss: true };
      // Calcul du prix en échec (réseau, serveur d'itinéraires) : un second essai, puis « à confirmer ».
      // Prix illisible (réglages incomplets) : traité comme un échec, jamais affiché « 0 F ».
      const quote = () =>
        catalog
          .quote(food.restaurant!.id, p)
          .then((q) => (q && Number.isFinite(q.fee) ? q : null))
          .catch(() => null);
      food.quote = (await quote()) ?? (await quote());
      if (!food.name) return { step: "FOOD_NAME", food, drop: p, replies: [{ text: FOOD_TEXTS.askName }] };
      return { ...showRecap(food), drop: p };
    }
    case "FOOD_NAME": {
      const name = msg.type === "text" ? msg.text.replace(/\s+/g, " ").trim().slice(0, 60) : "";
      if (name.length < 2 || msg.type !== "text" || msg.point) return { step: "FOOD_NAME", food, replies: [{ text: FOOD_TEXTS.askName }], miss: true };
      food.name = name;
      return showRecap(food);
    }
    case "FOOD_CONFIRM": {
      const slug = msg.type === "choice" ? msg.slug : "";
      const t = msg.type === "text" ? norm(msg.text) : "";
      if ((slug === "confirm:edit" || t === "modifier") && !fromMerchant(food)) return showCart(food);
      if (slug === "confirm:cancel" || t === "annuler" || t === "non") return { step: "DONE", food: { ...NEW_FOOD, cart: [] }, replies: [{ text: FOOD_TEXTS.cancelled }] };
      if (!(slug === "confirm:yes" || t === "confirmer" || t === "oui" || t === "ok")) return miss(showRecap(food));
      if (!ctx.drop) return { step: "FOOD_DROP", food, replies: [{ text: `${FOOD_TEXTS.askDrop} ${HOW_TO_SEND}` }] };
      const placed = await catalog
        .place({
          restaurantSlug: food.restaurant!.slug,
          customerName: food.name ?? "Client WhatsApp",
          customerPhone: ctx.phone,
          drop: ctx.drop,
          note: [food.liveCode ? `Vente en live ${food.liveCode}` : "Commande WhatsApp", ctx.keyword ? `mot clé ${ctx.keyword}` : ""].filter(Boolean).join(" · "),
          ...(food.liveCode ? { liveCode: food.liveCode } : {}),
          items: food.cart.map((l) => ({
            menuItemId: l.menuItemId,
            quantity: l.quantity,
            ...(l.variantId ? { variantId: l.variantId } : {}),
            ...(l.addonIds.length ? { addonIds: l.addonIds } : {}),
            ...(l.choices.length ? { choices: l.choices } : {}),
          })),
        })
        .catch((e: unknown) => ({ error: e instanceof Error ? e.message : "erreur" }));
      if ("error" in placed) {
        return {
          step: "DONE",
          food,
          replies: [{ text: `${FOOD_TEXTS.failed} (${cut(placed.error, 200)})\n${FOOD_TEXTS.toTeam}` }],
          done: "handoff",
          handoffReason: `Commande WhatsApp non créée : ${cut(placed.error, 120)}`,
        };
      }
      return {
        step: "DONE",
        food: { ...food, cart: [] },
        replies: [{ text: `${fromMerchant(food) ? LIVE_TEXTS.placedMerchant : FOOD_TEXTS.placed}\nCode : *${placed.code}*\nTotal : ${fmt(placed.total)}, ${FOOD_TEXTS.payment.toLowerCase()}\nSuis ta commande ici : ${placed.trackUrl}` }],
        done: "placed",
      };
    }
  }
}

const HOW_TO_SEND = "Appuie sur le trombone 📎, puis « Position », puis « Envoyer ma position actuelle ». Un lien Google Maps marche aussi.";

// Résumé de la commande en cours, pour l'alerte à l'équipe.
export function foodSummary(food: FoodState | null): string {
  if (!food?.restaurant) return "";
  const parts = [food.restaurant.name];
  if (food.cart.length) parts.push(food.cart.map((l) => `${l.quantity} × ${l.name}${l.label ? ` (${l.label})` : ""}`).join(", "));
  if (food.name) parts.push(`au nom de ${food.name}`);
  return parts.join(" · ");
}
