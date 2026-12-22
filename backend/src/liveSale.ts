// Vente en live (module en option, idée reprise de TackTack) : pendant son live TikTok, le commerce note chaque
// acheteur et ses articles dans l'onglet « Live » de son espace. Chaque panier reçoit un code (ZK1234) que le vendeur
// lit à l'antenne. Le client écrit ce code au WhatsApp de Zedeka : le robot reprend le panier, demande la position et
// crée une commande Zedeka livrée par un livreur Zedeka (src/whatsappFood.ts, liveStart).
//
// Étape 1 (décision de Rachade, 12 déc. 2026, 6 h 56) : saisie à la main, sans lecture automatique du live. Le robot
// répond sur le numéro de Zedeka. Tarif du module réglable par commerce : commission sur les ventes du live (10 % par
// défaut) ou forfait mensuel.
//
// Étape 2 (« continue avec les autres étapes », 12 déc. 2026, 7 h 33) : lecture automatique des commentaires du live
// (src/liveReader.ts, Cloudflare Containers) et détection d'intention (src/liveIntent.ts). Un « je prends » sur un
// article reconnu crée le panier tout seul ; un numéro laissé en commentaire, si le vendeur a annoncé dans le live
// qu'il sert à recevoir le code, déclenche le message WhatsApp ; les autres acheteurs probables vont dans le rapport.

import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { effectiveCommissionRate, firstError, MIN_COMMISSION_RATE } from "./util.js";
import { normalizePhone } from "./customer.js";
import { checkChoice, choiceError, joinChoice, optionGroups, requiredGroupsOf } from "./pricing.js";
import type { CatRestaurant, FoodLine, LiveCartFound } from "./whatsappFood.js";
import { keywordAnalyzer, type LiveAnalysis, type LiveAnalyzer, type LiveProduct } from "./liveIntent.js";

export const LIVE_CART_TTL_MS = 48 * 3_600_000; // un panier vaut 48 heures après le live
export const LIVE_FEE_MODES = ["COMMISSION", "FIXED"] as const;
export type LiveFeeMode = (typeof LIVE_FEE_MODES)[number];
export const LIVE_DEFAULT_COMMISSION = 10;
const MAX_LINES = 20;
const MAX_QTY = 50;

export type LiveLine = { menuItemId: string; quantity: number; variantId?: string; choices?: string[]; note?: string };
export type LiveTerms = { mode: LiveFeeMode; commissionRate: number; monthlyFee: number | null };

export const liveTermsOf = (r: { liveFeeMode: string; liveCommissionRate: number; liveMonthlyFee: number | null }): LiveTerms => ({
  mode: r.liveFeeMode === "FIXED" ? "FIXED" : "COMMISSION",
  commissionRate: r.liveCommissionRate,
  monthlyFee: r.liveMonthlyFee,
});

// Commission prélevée sur une commande venue d'un panier de live. Forfait mensuel : la commission obligatoire de 5 %
// s'ajoute au forfait (décision du 22 décembre 2026, src/util.ts).
export const liveCommission = (terms: LiveTerms, subtotal: number) =>
  Math.round((subtotal * (terms.mode === "FIXED" ? MIN_COMMISSION_RATE : effectiveCommissionRate(terms.commissionRate))) / 100);

// Forfaits mensuels du live (tarif FIXED, module ouvert) des restaurants et des boutiques : jamais prélevés sur les
// ventes, donc listés à facturer avec les abonnements (Comptabilité, audit du 15 décembre 2026).
export async function liveMonthlyFees(prisma: PrismaClient) {
  const where = { liveEnabled: true, liveFeeMode: "FIXED", liveMonthlyFee: { gt: 0 } };
  const [restaurants, merchants] = await Promise.all([
    prisma.restaurant.findMany({ where: { ...where, deletedAt: null }, select: { id: true, name: true, phone: true, liveMonthlyFee: true }, orderBy: { name: "asc" } }),
    prisma.merchant.findMany({ where: { ...where, active: true }, select: { id: true, shopName: true, phone: true, liveMonthlyFee: true }, orderBy: { shopName: "asc" } }),
  ]);
  const rows = [
    ...restaurants.map((r) => ({ id: r.id, name: r.name, phone: r.phone, monthlyFee: r.liveMonthlyFee ?? 0, owner: "RESTAURANT" as const })),
    ...merchants.map((m) => ({ id: m.id, name: m.shopName, phone: m.phone, monthlyFee: m.liveMonthlyFee ?? 0, owner: "MERCHANT" as const })),
  ];
  return { rows, total: rows.reduce((s, r) => s + r.monthlyFee, 0) };
}

export const liveCodeShape = (code: string) => /^ZK\d{4}$/.test(code);

// Code libre parmi les paniers encore valables (4 chiffres, 1000 à 9999).
export async function newLiveCode(prisma: PrismaClient, now = new Date(), random = Math.random): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const code = `ZK${1000 + Math.floor(random() * 9000)}`;
    const used = await prisma.liveCart.findFirst({ where: { code, status: "OPEN", createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } }, select: { id: true } });
    if (!used) return code;
  }
  throw new Error("Aucun code libre, réessayez");
}

const lineInput = z.object({
  menuItemId: z.string().min(1),
  quantity: z.number().int().min(1).max(MAX_QTY),
  variantId: z.string().min(1).optional(),
  choices: z.array(z.string().max(60)).max(10).optional(),
  note: z.string().trim().max(140).optional(),
});
// Numéro de l'acheteur : seulement s'il a accepté d'être contacté sur WhatsApp (case cochée par le vendeur).
const phoneFields = {
  buyerPhone: z.string().trim().max(20).optional(),
  consent: z.boolean().optional(),
};
const cartInput = z.object({
  buyer: z.string().trim().min(1, "Pseudo de l'acheteur obligatoire").max(60),
  items: z.array(lineInput).min(1, "Ajoutez au moins un article").max(MAX_LINES),
  ...phoneFields,
});
const cartPatch = z.object({
  ...phoneFields,
  buyer: z.string().trim().min(1).max(60).optional(),
  items: z.array(lineInput).min(1).max(MAX_LINES).optional(),
  status: z.enum(["OPEN", "CANCELLED"]).optional(),
});
const sessionInput = z.object({
  title: z.string().trim().max(80).optional(),
  tiktokHandle: z.string().trim().max(40).optional(),
  itemIds: z.array(z.string().min(1)).max(100).default([]),
  autoRead: z.boolean().optional(),
  phoneConsent: z.boolean().optional(),
});

// Lecteur des commentaires d'un live (conteneur, src/liveReader.ts).
export type LiveReaderComment = { seq: number; user: string; nickname: string; text: string; at?: number };
export type LiveReaderPoll = { status: string; error: string | null; lastSeq: number; restarted: boolean; comments: LiveReaderComment[] };
export type LiveReaderClient = { start(handle: string): Promise<void>; poll(after: number): Promise<LiveReaderPoll>; stop(): Promise<void> };
export type LiveReaderFactory = (sessionId: string) => LiveReaderClient;
const READER_RETRY_MS = 30_000; // nouvel essai de connexion au live (compte pas encore en direct, coupure)
const ANALYZE_BATCH = 100;
const COMMENT_ROWS_PER_INSERT = 6; // D1 : 100 valeurs au plus par requête (14 colonnes par commentaire)

type MenuRow = {
  id: string;
  name: string;
  price: number;
  category: string | null;
  imageUrl: string | null;
  available: boolean;
  onSiteOnly: boolean;
  stock: number | null;
  options: unknown;
  requiredGroups: unknown;
  unitName: string | null;
  variants: { id: string; name: string; price: number }[];
};

// Articles vendables en live : disponibles à la livraison, sans supplément obligatoire ni plat « à composer ».
export function liveSellable(i: MenuRow): boolean {
  return i.available && !i.onSiteOnly && (i.stock === null || i.stock > 0) && !requiredGroupsOf(i.requiredGroups).length && !i.unitName?.trim();
}

// Vendeur du live : un commerce (restaurant ou boutique, carte du commerce) ou un marchand de colis de l'appli
// marchand (ses articles en stock, avec un prix de vente).
export type LiveOwner = { kind: "RESTAURANT" | "MERCHANT"; id: string };
export const ownerKey = (o: LiveOwner) => (o.kind === "MERCHANT" ? { merchantId: o.id } : { restaurantId: o.id });
export const ownerOfRow = (r: { restaurantId: string | null; merchantId: string | null }): LiveOwner =>
  r.merchantId ? { kind: "MERCHANT", id: r.merchantId } : { kind: "RESTAURANT", id: r.restaurantId ?? "" };

async function ownerProfile(prisma: PrismaClient, o: LiveOwner) {
  const select = { liveEnabled: true, liveFeeMode: true, liveCommissionRate: true, liveMonthlyFee: true } as const;
  if (o.kind === "MERCHANT") {
    const m = await prisma.merchant.findUniqueOrThrow({ where: { id: o.id }, select: { ...select, shopName: true } });
    return { ...m, name: m.shopName };
  }
  return prisma.restaurant.findUniqueOrThrow({ where: { id: o.id }, select: { ...select, name: true } });
}

// Articles d'un marchand : son stock (entrepôt et boutique) avec un prix de vente, sans variante ni choix.
async function merchantMenu(prisma: PrismaClient, merchantId: string): Promise<MenuRow[]> {
  const rows = await prisma.stockItem.findMany({
    where: { merchantId, archivedAt: null, price: { not: null } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, price: true, quantity: true, shopQuantity: true },
  });
  return rows.map((i) => ({
    id: i.id,
    name: i.name,
    price: i.price ?? 0,
    category: null,
    imageUrl: null,
    available: true,
    onSiteOnly: false,
    stock: Math.max(0, i.quantity) + Math.max(0, i.shopQuantity),
    options: [],
    requiredGroups: [],
    unitName: null,
    variants: [],
  }));
}

async function liveMenu(prisma: PrismaClient, owner: LiveOwner | string): Promise<MenuRow[]> {
  const o: LiveOwner = typeof owner === "string" ? { kind: "RESTAURANT", id: owner } : owner;
  if (o.kind === "MERCHANT") return merchantMenu(prisma, o.id);
  const rows = await prisma.menuItem.findMany({
    where: { restaurantId: o.id },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      price: true,
      category: true,
      imageUrl: true,
      available: true,
      onSiteOnly: true,
      stock: true,
      options: true,
      requiredGroups: true,
      unitName: true,
      variants: { orderBy: { sortOrder: "asc" }, select: { id: true, name: true, price: true } },
    },
  });
  return rows as MenuRow[];
}

// Lignes d'un panier, vérifiées et chiffrées avec la carte du commerce. Lève une erreur lisible si un article manque.
export function priceLiveLines(lines: LiveLine[], menu: MenuRow[]): { lines: FoodLine[]; amount: number } {
  const out: FoodLine[] = lines.map((l) => {
    const item = menu.find((m) => m.id === l.menuItemId);
    if (!item || !liveSellable(item)) throw new LiveError(400, `Article indisponible${item ? ` : ${item.name}` : ""}`);
    const variant = l.variantId ? item.variants.find((v) => v.id === l.variantId) : undefined;
    if (l.variantId && !variant) throw new LiveError(400, `Variante inconnue pour « ${item.name} »`);
    if (!variant && item.variants.length) throw new LiveError(400, `Choisissez une variante pour « ${item.name} »`);
    const groups = optionGroups(item.options);
    const choices = groups.map((g, i) => {
      const picked = checkChoice(g, l.choices?.[i]);
      if (!picked) throw new LiveError(400, choiceError(g, l.choices?.[i], item.name));
      return joinChoice(picked);
    });
    const unit = variant ? variant.price : item.price;
    return {
      menuItemId: item.id,
      name: item.name,
      quantity: l.quantity,
      unit,
      ...(variant ? { variantId: variant.id } : {}),
      addonIds: [],
      choices,
      label: [variant?.name, ...choices, l.note ? `Note : ${l.note}` : ""].filter(Boolean).join(" · "),
    };
  });
  return { lines: out, amount: out.reduce((s, l) => s + l.unit * l.quantity, 0) };
}

// Numéro saisi : vide = aucun ; sinon un numéro du Togo, avec l'accord de l'acheteur.
export function buyerPhoneOf(raw: string | undefined, consent: boolean | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (!raw.trim()) return null;
  const p = normalizePhone(raw);
  if (!p) throw new LiveError(400, "Numéro de l'acheteur invalide (numéro du Togo)");
  if (consent !== true) throw new LiveError(400, "Cochez « L'acheteur accepte d'être contacté sur WhatsApp » pour garder son numéro");
  return p;
}

// Message WhatsApp avec le code (modèle Meta « vente en live », variables boutique et code). null : pas de modèle
// approuvé ou robot éteint : le vendeur lit le code à l'antenne.
export type LiveInvite = (phone: string, vars: { boutique: string; code: string }) => Promise<void>;

export class LiveError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const parseLines = (raw: string): LiveLine[] => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as LiveLine[]) : [];
  } catch {
    return [];
  }
};
const parseIds = (raw: string): string[] => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

// ---------------------------------------------------------------------------------------------------------------
// Robot WhatsApp : panier retrouvé par son code.

export async function liveCartForBot(prisma: PrismaClient, code: string, now: Date): Promise<LiveCartFound | { error: string } | null> {
  if (!liveCodeShape(code)) return null;
  const cart = await prisma.liveCart.findFirst({
    where: { code, createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } },
    orderBy: { createdAt: "desc" },
  });
  if (!cart || cart.status === "CANCELLED") return null;
  if (cart.status === "ORDERED") return { error: `Le panier ${code} est déjà commandé${cart.orderCode ? ` (commande ${cart.orderCode})` : ""}. Notre équipe te répond ici si besoin.` };
  if (cart.merchantId) return merchantCartForBot(prisma, cart, code);
  const r = await prisma.restaurant.findFirst({
    where: { id: cart.restaurantId ?? "", active: true, deletedAt: null, liveEnabled: true },
    select: { id: true, slug: true, name: true, minOrderAmount: true, deliveryTimeMin: true, deliveryTimeMax: true },
  });
  if (!r) return { error: `Le panier ${code} n'est plus disponible. Notre équipe te répond ici.` };
  let priced;
  try {
    priced = priceLiveLines(parseLines(cart.items), await liveMenu(prisma, r.id));
  } catch (e) {
    return { error: `Un article du panier ${code} n'est plus disponible (${(e as Error).message}). Notre équipe te répond ici.` };
  }
  const restaurant: CatRestaurant = { id: r.id, slug: r.slug, name: r.name, minOrder: 0, delay: `${r.deliveryTimeMin}–${r.deliveryTimeMax} min` };
  return { code, restaurant, lines: priced.lines };
}

// Acheteur qui a laissé son numéro et reçu le message du robot : sa réponse (position ou autre) reprend son panier,
// sans code à écrire (demande de Rachade, 12 déc. 2026). Le panier invité le plus récent, encore ouvert.
export async function liveCartByPhoneForBot(prisma: PrismaClient, phone: string, now: Date): Promise<LiveCartFound | null> {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const cart = await prisma.liveCart.findFirst({
    where: { buyerPhone: { in: [`+${digits}`, digits] }, status: "OPEN", invitedAt: { not: null }, createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } },
    orderBy: { createdAt: "desc" },
    select: { code: true },
  });
  if (!cart) return null;
  const found = await liveCartForBot(prisma, cart.code, now);
  return found && !("error" in found) ? found : null;
}

// Panier d'un marchand de colis : le robot le reprend comme un panier de commerce ; l'identifiant « merchant:… »
// dit au catalogue du robot de chiffrer et de créer un colis du marchand vers l'acheteur (src/liveMerchant.ts).
export const MERCHANT_PREFIX = "merchant:";
async function merchantCartForBot(prisma: PrismaClient, cart: { items: string; merchantId: string | null }, code: string): Promise<LiveCartFound | { error: string }> {
  const m = await prisma.merchant.findFirst({ where: { id: cart.merchantId ?? "", active: true, liveEnabled: true }, select: { id: true, shopName: true } });
  if (!m) return { error: `Le panier ${code} n'est plus disponible. Notre équipe te répond ici.` };
  let priced;
  try {
    priced = priceLiveLines(parseLines(cart.items), await merchantMenu(prisma, m.id));
  } catch (e) {
    return { error: `Un article du panier ${code} n'est plus disponible (${(e as Error).message}). Notre équipe te répond ici.` };
  }
  return { code, restaurant: { id: `${MERCHANT_PREFIX}${m.id}`, slug: `${MERCHANT_PREFIX}${m.id}`, name: m.shopName, minOrder: 0, delay: "" }, lines: priced.lines };
}

// Panier ouvert d'un marchand, chiffré avec son stock : pour créer le colis.
export async function merchantLiveCart(prisma: PrismaClient, merchantId: string, code: string, now: Date) {
  const cart = await prisma.liveCart.findFirst({
    where: { code, merchantId, status: "OPEN", createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } },
  });
  if (!cart) return null;
  return { cart, priced: priceLiveLines(parseLines(cart.items), await merchantMenu(prisma, merchantId)) };
}

// Le numéro qui commande est-il celui laissé par l'acheteur pendant le live ? Panier sans numéro : le code suffit.
// Comparaison sur les 8 derniers chiffres (+228 90 00 00 00 = 90000000).
export function liveBuyerMatches(buyerPhone: string | null, phone: string | null | undefined): boolean {
  if (!buyerPhone) return true;
  const tail = (p: string) => p.replace(/\D/g, "").slice(-8);
  return !!phone && tail(phone).length === 8 && tail(phone) === tail(buyerPhone);
}

// Commande créée avec un code de live : le panier doit être ouvert, de ce commerce, et le module allumé. Panier avec le
// numéro de l'acheteur : seul ce numéro peut le commander (audit du 15 décembre 2026 : le code ZK1234 se lit dans
// les commentaires du live, un autre ne doit pas prendre le panier).
export async function liveOrderTerms(
  prisma: PrismaClient,
  restaurant: { id: string; liveEnabled: boolean; liveFeeMode: string; liveCommissionRate: number; liveMonthlyFee: number | null },
  code: string,
  now: Date,
  phone?: string | null,
): Promise<{ cartId: string; terms: LiveTerms } | { error: string }> {
  if (!restaurant.liveEnabled) return { error: "La vente en live n'est pas activée pour ce commerce" };
  const cart = await prisma.liveCart.findFirst({
    where: { code, restaurantId: restaurant.id, status: "OPEN", createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } },
    select: { id: true, buyerPhone: true },
  });
  if (!cart) return { error: `Panier ${code} introuvable ou déjà commandé` };
  if (!liveBuyerMatches(cart.buyerPhone, phone)) return { error: `Le panier ${code} est réservé au numéro laissé pendant le live` };
  return { cartId: cart.id, terms: liveTermsOf(restaurant) };
}

export async function markLiveOrdered(prisma: PrismaClient, cartId: string, order: { id: string; code: string }) {
  await prisma.liveCart.update({ where: { id: cartId }, data: { status: "ORDERED", orderId: order.id, orderCode: order.code } });
}

type ReportCart = { status: string; amount: number; buyer: string; code: string; buyerPhone: string | null; invitedAt: Date | null; orderCode: string | null };

// Bilan d'un live. « À relancer sans numéro » : acheteurs qui n'ont ni commandé ni laissé de numéro ; le vendeur les
// relance pendant un prochain live ou dans les commentaires.
export function liveReport<C extends ReportCart>(carts: C[]) {
  const sum = (list: C[]) => list.reduce((s, c) => s + c.amount, 0);
  const ordered = carts.filter((c) => c.status === "ORDERED");
  const open = carts.filter((c) => c.status === "OPEN");
  const withPhone = open.filter((c) => c.buyerPhone);
  const withoutPhone = open.filter((c) => !c.buyerPhone);
  return {
    totals: {
      carts: carts.length,
      ordered: ordered.length,
      orderedAmount: sum(ordered),
      open: open.length,
      openAmount: sum(open),
      cancelled: carts.filter((c) => c.status === "CANCELLED").length,
    },
    ordered,
    waitingWithPhone: withPhone,
    toFollowUp: withoutPhone,
  };
}

// Acheteurs probables sans panier : ils ont écrit pour acheter (article pas reconnu) ou posé une question pendant le
// live. Le vendeur les relance (avec leur numéro s'ils l'ont laissé).
type ProspectComment = { buyer: string; nickname: string | null; text: string; intent: string; phone: string | null; action: string | null };
export function liveProspects(comments: ProspectComment[], carts: { buyer: string }[]) {
  const withCart = new Set(carts.map((c) => c.buyer));
  const by = new Map<string, { buyer: string; nickname: string; phone: string | null; buy: number; questions: number; lastText: string }>();
  for (const c of comments) {
    if (withCart.has(c.buyer) || (c.intent !== "BUY" && c.intent !== "QUESTION" && !c.phone)) continue;
    const p = by.get(c.buyer) ?? { buyer: c.buyer, nickname: c.nickname || c.buyer, phone: null, buy: 0, questions: 0, lastText: "" };
    if (c.intent === "BUY") p.buy++;
    if (c.intent === "QUESTION") p.questions++;
    if (c.phone) p.phone = c.phone;
    p.lastText = c.text;
    by.set(c.buyer, p);
  }
  // Les plus décidés d'abord : intention d'achat, puis numéro laissé, puis nombre de questions.
  return [...by.values()].sort((a, b) => b.buy - a.buy || Number(!!b.phone) - Number(!!a.phone) || b.questions - a.questions);
}

// ---------------------------------------------------------------------------------------------------------------
// Onglet « Live » de l'espace commerce (gérant et manageuse).

// Moteur du live, sans requête HTTP : envoi du code par WhatsApp, lecteur des commentaires et leur analyse. Utilisé
// par l'onglet Live du vendeur et par la tâche planifiée qui lit les lives en arrière-plan (syncOpenLives).
type LiveEngineOpts = { invite?: LiveInvite | null; reader?: LiveReaderFactory | null; analyzer?: LiveAnalyzer | null };
export function liveEngine(prisma: PrismaClient, opts: LiveEngineOpts) {
  // Envoi du code par WhatsApp, une fois par panier, s'il a un numéro et qu'un modèle est configuré.
  const invite = async <C extends { id: string; code: string; buyerPhone: string | null; invitedAt: Date | null; status: string }>(cart: C): Promise<C> => {
    if (!opts.invite || !cart.buyerPhone || cart.invitedAt || cart.status !== "OPEN") return cart;
    const r = await ownerProfile(prisma, ownerOfRow(cart as unknown as { restaurantId: string | null; merchantId: string | null }));
    try {
      await opts.invite(cart.buyerPhone, { boutique: r.name, code: cart.code });
      return (await prisma.liveCart.update({ where: { id: cart.id }, data: { invitedAt: new Date(), inviteError: null } })) as unknown as C;
    } catch (e) {
      return (await prisma.liveCart.update({ where: { id: cart.id }, data: { inviteError: (e as Error).message.slice(0, 300) } })) as unknown as C;
    }
  };

  type SessionRow = Awaited<ReturnType<typeof prisma.liveSession.create>>;
  const startReader = async (s: SessionRow): Promise<SessionRow> => {
    if (!opts.reader || !s.tiktokHandle) return s;
    try {
      await opts.reader(s.id).start(s.tiktokHandle);
      return await prisma.liveSession.update({ where: { id: s.id }, data: { readerStatus: "connecting", readerError: null, readerStartedAt: new Date() } });
    } catch (e) {
      return await prisma.liveSession.update({ where: { id: s.id }, data: { readerStatus: "error", readerError: (e as Error).message.slice(0, 300), readerStartedAt: new Date() } });
    }
  };
  const stopReader = async (s: SessionRow): Promise<SessionRow> => {
    if (!opts.reader || !s.autoRead) return s;
    await opts
      .reader(s.id)
      .stop()
      .catch((e) => console.error("vente en live : arrêt du lecteur", e));
    return await prisma.liveSession.update({ where: { id: s.id }, data: { readerStatus: "stopped" } });
  };

  // Articles que l'analyse peut reconnaître : ceux du jour s'il y en a, sinon tous les articles vendables.
  const liveProducts = (menu: MenuRow[], itemIds: string[]): LiveProduct[] => {
    const sellable = menu.filter(liveSellable);
    const chosen = itemIds.length ? sellable.filter((i) => itemIds.includes(i.id)) : [];
    return (chosen.length ? chosen : sellable).map((i) => ({ id: i.id, name: i.name, price: i.price, variants: i.variants, options: optionGroups(i.options) }));
  };

  const syncSession = async (s: SessionRow) => {
    const reader = opts.reader!(s.id);
    const now = new Date();
    let poll: LiveReaderPoll;
    try {
      poll = await reader.poll(s.lastSeq);
    } catch (e) {
      const error = (e as Error).message.slice(0, 300);
      await prisma.liveSession.update({ where: { id: s.id }, data: { readerStatus: "error", readerError: error } });
      return { status: "error", error, read: 0, actions: 0 };
    }
    // Pas (encore) connecté : nouvel essai toutes les 30 secondes, sauf si le live est terminé.
    const down = ["idle", "stopped", "disconnected", "error", "offline"].includes(poll.status);
    if (down && (!s.readerStartedAt || now.getTime() - s.readerStartedAt.getTime() > READER_RETRY_MS)) {
      await reader.start(s.tiktokHandle!).catch(() => {});
      await prisma.liveSession.update({ where: { id: s.id }, data: { readerStartedAt: now } });
    }
    const fresh = poll.comments.filter((c) => poll.restarted || c.seq > s.lastSeq);
    // Le panneau du vendeur et la tâche planifiée peuvent lire en même temps : seul celui qui avance le curseur
    // traite ces commentaires (pas de panier en double).
    const claimed = await prisma.liveSession.updateMany({
      where: { id: s.id, lastSeq: s.lastSeq },
      data: { lastSeq: poll.lastSeq, readerStatus: poll.status, readerError: poll.error },
    });
    if (!claimed.count) return { status: poll.status, error: poll.error, read: 0, actions: 0 };
    let actions = 0;
    if (fresh.length) {
      const menu = await liveMenu(prisma, ownerOfRow(s));
      const products = liveProducts(menu, parseIds(s.itemIds));
      const analyzer = opts.analyzer ?? keywordAnalyzer;
      for (let i = 0; i < fresh.length; i += ANALYZE_BATCH) {
        const batch = fresh.slice(i, i + ANALYZE_BATCH);
        const { analyses, by } = await analyzer(
          batch.map((c) => ({ seq: c.seq, user: c.user, nickname: c.nickname, text: c.text })),
          products,
        );
        actions += await applyAnalyses(s, batch, analyses, by, menu);
      }
    }
    return { status: poll.status, error: poll.error, read: fresh.length, actions };
  };

  // Ce que chaque commentaire déclenche, dans l'ordre du live. Seuls les commentaires utiles sont gardés.
  const applyAnalyses = async (s: SessionRow, comments: LiveReaderComment[], analyses: LiveAnalysis[], by: string, menu: MenuRow[]) => {
    const rows: { seq: number; buyer: string; nickname: string; text: string; intent: string; items: string; phone: string | null; cartId: string | null; action: string | null }[] = [];
    let actions = 0;
    const openCart = (buyer: string) =>
      prisma.liveCart.findFirst({ where: { sessionId: s.id, buyer, status: "OPEN" }, orderBy: { createdAt: "desc" } });
    const knownPhone = async (buyer: string): Promise<string | null> => {
      if (!s.phoneConsent) return null;
      const pending = rows.filter((r) => r.buyer === buyer && r.phone).at(-1)?.phone;
      if (pending) return pending;
      const c = await prisma.liveComment.findFirst({ where: { sessionId: s.id, buyer, phone: { not: null } }, orderBy: { seq: "desc" }, select: { phone: true } });
      return c?.phone ?? null;
    };
    for (const c of comments) {
      const a = analyses.find((x) => x.seq === c.seq);
      const buyer = (c.user || c.nickname || "inconnu").replace(/^@/, "").slice(0, 60);
      if (!a || (a.intent === "OTHER" && !a.phone)) continue;
      let action: string | null = null;
      let cartId: string | null = null;
      const phone = s.phoneConsent ? a.phone : null;
      if (a.intent === "CANCEL") {
        const cart = await openCart(buyer);
        if (cart) {
          await prisma.liveCart.update({ where: { id: cart.id }, data: { status: "CANCELLED" } });
          action = "CANCELLED";
          cartId = cart.id;
        }
      } else if (a.intent === "BUY") {
        let priced: { amount: number } | null = null;
        try {
          priced = a.items.length ? priceLiveLines(a.items, menu) : null;
        } catch {
          priced = null;
        }
        const cart = await openCart(buyer);
        if (priced && cart) {
          const lines = [...parseLines(cart.items), ...a.items].slice(0, MAX_LINES);
          const total = priceLiveLines(lines, menu).amount;
          await prisma.liveCart.update({ where: { id: cart.id }, data: { items: JSON.stringify(lines), amount: total } });
          action = "ADDED";
          cartId = cart.id;
        } else if (priced) {
          const created = await prisma.liveCart.create({
            data: {
              sessionId: s.id,
              ...ownerKey(ownerOfRow(s)),
              code: await newLiveCode(prisma),
              buyer,
              buyerPhone: phone ?? (await knownPhone(buyer)),
              items: JSON.stringify(a.items),
              amount: priced.amount,
              source: "AUTO",
            },
          });
          await invite(created);
          action = "CART";
          cartId = created.id;
        } else action = "TODO";
      }
      // Numéro laissé (et annoncé par le vendeur) : rattaché au panier ouvert de l'acheteur, puis message WhatsApp.
      if (phone && action !== "CART" && action !== "CANCELLED") {
        const cart = await openCart(buyer);
        if (cart && !cart.buyerPhone) {
          await invite(await prisma.liveCart.update({ where: { id: cart.id }, data: { buyerPhone: phone, invitedAt: null, inviteError: null } }));
          cartId = cart.id;
          action ??= "PHONE";
        }
      }
      if (action && action !== "TODO") actions++;
      rows.push({ seq: c.seq, buyer, nickname: c.nickname.slice(0, 60) || buyer, text: c.text.slice(0, 500), intent: a.intent, items: JSON.stringify(a.items), phone, cartId, action });
    }
    for (let i = 0; i < rows.length; i += COMMENT_ROWS_PER_INSERT) {
      await prisma.liveComment.createMany({ data: rows.slice(i, i + COMMENT_ROWS_PER_INSERT).map((r) => ({ ...r, sessionId: s.id, ...ownerKey(ownerOfRow(s)), analyzer: by })) });
    }
    return actions;
  };

  return { invite, startReader, stopReader, syncSession };
}

// Tâche planifiée (chaque minute) : les lives en lecture automatique continuent d'être lus en arrière-plan, même
// quand le vendeur a fermé l'onglet Live (demande de Rachade, 12 déc. 2026). Un live ouvert depuis plus de
// LIVE_BACKGROUND_HOURS n'est plus lu (oublié ouvert).
const LIVE_BACKGROUND_HOURS = 12;
export async function syncOpenLives(prisma: PrismaClient, opts: LiveEngineOpts, now = new Date()) {
  if (!opts.reader) return 0;
  const { syncSession } = liveEngine(prisma, opts);
  const sessions = await prisma.liveSession.findMany({
    where: { status: "OPEN", autoRead: true, tiktokHandle: { not: null }, startedAt: { gt: new Date(now.getTime() - LIVE_BACKGROUND_HOURS * 3_600_000) } },
    take: 20,
  });
  let actions = 0;
  for (const s of sessions) actions += (await syncSession(s)).actions;
  return actions;
}

export function liveSaleRouter(
  prisma: PrismaClient,
  ownerOf: (res: Response) => string | LiveOwner,
  opts: { whatsapp: () => Promise<string>; invite?: LiveInvite | null; reader?: LiveReaderFactory | null; analyzer?: LiveAnalyzer | null; aiReady?: boolean },
) {
  const router = Router();
  const own = (res: Response): LiveOwner => {
    const o = ownerOf(res);
    return typeof o === "string" ? { kind: "RESTAURANT", id: o } : o;
  };
  const key = (res: Response) => ownerKey(own(res));
  const fail = (res: Response, e: unknown) => {
    if (e instanceof LiveError) res.status(e.status).json({ error: e.message });
    else throw e;
  };
  const view = <C extends { items: string }>(c: C) => ({ ...c, items: parseLines(c.items) });
  const { invite, startReader, stopReader, syncSession } = liveEngine(prisma, opts);

  // Live en cours, ses paniers, les articles vendables et le tarif du module.
  router.get("/", async (_req, res) => {
    const now = new Date();
    const [r, session, menu, whatsapp] = await Promise.all([
      ownerProfile(prisma, own(res)),
      prisma.liveSession.findFirst({ where: { ...key(res), status: "OPEN" }, orderBy: { startedAt: "desc" } }),
      liveMenu(prisma, own(res)),
      opts.whatsapp(),
    ]);
    // Paniers du live en cours, sinon ceux des dernières 48 heures (clients qui écrivent après le live).
    const carts = await prisma.liveCart.findMany({
      where: session ? { sessionId: session.id } : { ...key(res), createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({
      shop: r.name,
      terms: liveTermsOf(r),
      whatsapp,
      inviteReady: !!opts.invite,
      readerReady: !!opts.reader,
      aiReady: !!opts.aiReady,
      session: session ? { ...session, itemIds: parseIds(session.itemIds) } : null,
      carts: carts.map(view),
      // Commentaires utiles lus dans le live (achats, annulations, questions, numéros), du plus récent au plus ancien.
      comments: session ? (await prisma.liveComment.findMany({ where: { sessionId: session.id }, orderBy: [{ createdAt: "desc" }, { seq: "desc" }], take: 150 })).map(view) : [],
      products: menu
        .filter(liveSellable)
        .map((i) => ({ id: i.id, name: i.name, price: i.price, category: i.category, imageUrl: i.imageUrl, stock: i.stock, variants: i.variants, options: optionGroups(i.options) })),
    });
  });

  // Lancer un live (un seul à la fois : l'ancien est terminé).
  router.post("/sessions", async (req, res) => {
    const parsed = sessionInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const d = parsed.data;
    const handle = d.tiktokHandle?.replace(/^@/, "") || null;
    if (d.autoRead && !handle) {
      res.status(400).json({ error: "Indiquez le compte TikTok du live pour la lecture automatique" });
      return;
    }
    if (d.autoRead && !opts.reader) {
      res.status(409).json({ error: "La lecture automatique du live n'est pas encore disponible" });
      return;
    }
    const now = new Date();
    for (const old of await prisma.liveSession.findMany({ where: { ...key(res), status: "OPEN" } })) await stopReader(old);
    await prisma.liveSession.updateMany({ where: { ...key(res), status: "OPEN" }, data: { status: "CLOSED", endedAt: now } });
    let s = await prisma.liveSession.create({
      data: { ...key(res), title: d.title || null, tiktokHandle: handle, itemIds: JSON.stringify(d.itemIds), autoRead: !!d.autoRead, phoneConsent: !!d.phoneConsent },
    });
    if (s.autoRead) s = await startReader(s);
    res.status(201).json({ ...s, itemIds: d.itemIds });
  });

  // Articles du jour, titre : modifiables pendant le live.
  router.patch("/sessions/:id", async (req, res) => {
    const parsed = sessionInput.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, ...key(res) } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    const d = parsed.data;
    const handle = d.tiktokHandle !== undefined ? d.tiktokHandle.replace(/^@/, "") || null : s.tiktokHandle;
    if (d.autoRead && (!handle || !opts.reader)) {
      res.status(handle ? 409 : 400).json({ error: handle ? "La lecture automatique du live n'est pas encore disponible" : "Indiquez le compte TikTok du live pour la lecture automatique" });
      return;
    }
    let updated = await prisma.liveSession.update({
      where: { id: s.id },
      data: {
        ...(d.title !== undefined ? { title: d.title || null } : {}),
        ...(d.tiktokHandle !== undefined ? { tiktokHandle: handle } : {}),
        ...(d.itemIds !== undefined ? { itemIds: JSON.stringify(d.itemIds) } : {}),
        ...(d.autoRead !== undefined ? { autoRead: d.autoRead } : {}),
        ...(d.phoneConsent !== undefined ? { phoneConsent: d.phoneConsent } : {}),
      },
    });
    // Lecture allumée, ou compte changé : (re)connexion au live. Lecture éteinte : on libère le lecteur.
    if (updated.status === "OPEN" && updated.autoRead && (!s.autoRead || handle !== s.tiktokHandle)) updated = await startReader(updated);
    if (s.autoRead && !updated.autoRead) updated = await stopReader(updated);
    res.json({ ...updated, itemIds: parseIds(updated.itemIds) });
  });

  // Fin du live : les paniers restent valables 48 heures.
  router.post("/sessions/:id/stop", async (req, res) => {
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, ...key(res) } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    await stopReader(s);
    const updated = await prisma.liveSession.update({ where: { id: s.id }, data: { status: "CLOSED", endedAt: s.endedAt ?? new Date() } });
    res.json({ ...updated, itemIds: parseIds(updated.itemIds) });
  });

  // Lecture du live : le panneau du vendeur appelle cette adresse toutes les quelques secondes. Nouveaux commentaires
  // lus, analysés, et paniers créés, complétés ou annulés.
  router.post("/sessions/:id/sync", async (req, res) => {
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, ...key(res) } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    if (s.status !== "OPEN" || !s.autoRead || !opts.reader || !s.tiktokHandle) {
      res.json({ status: s.readerStatus, error: s.readerError, read: 0, actions: 0 });
      return;
    }
    res.json(await syncSession(s));
  });

  // Nouveau panier pour un acheteur du live : code ZK à lire à l'antenne.
  router.post("/carts", async (req, res) => {
    const parsed = cartInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const session = await prisma.liveSession.findFirst({ where: { ...key(res), status: "OPEN" }, orderBy: { startedAt: "desc" } });
      if (!session) throw new LiveError(409, "Lancez d'abord le live");
      const priced = priceLiveLines(parsed.data.items, await liveMenu(prisma, own(res)));
      const buyerPhone = buyerPhoneOf(parsed.data.buyerPhone, parsed.data.consent) ?? null;
      const cart = await prisma.liveCart.create({
        data: {
          sessionId: session.id,
          ...key(res),
          code: await newLiveCode(prisma),
          buyer: parsed.data.buyer.replace(/^@/, ""),
          buyerPhone,
          items: JSON.stringify(parsed.data.items),
          amount: priced.amount,
        },
      });
      res.status(201).json(view(await invite(cart)));
    } catch (e) {
      fail(res, e);
    }
  });

  // Corriger un panier (« plutôt le rouge », « finalement non »), tant qu'il n'est pas commandé.
  router.patch("/carts/:id", async (req, res) => {
    const parsed = cartPatch.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const cart = await prisma.liveCart.findFirst({ where: { id: req.params.id, ...key(res) } });
    if (!cart) {
      res.status(404).json({ error: "Panier introuvable" });
      return;
    }
    try {
      if (cart.status === "ORDERED") throw new LiveError(409, "Panier déjà commandé : il ne change plus");
      const d = parsed.data;
      const buyerPhone = buyerPhoneOf(d.buyerPhone, d.consent);
      const priced = d.items ? priceLiveLines(d.items, await liveMenu(prisma, own(res))) : null;
      // Panier annulé puis repris : son code a pu être donné à un autre acheteur entre-temps.
      const reopened = d.status === "OPEN" && cart.status !== "OPEN";
      const taken = reopened && (await prisma.liveCart.findFirst({ where: { code: cart.code, status: "OPEN", id: { not: cart.id } }, select: { id: true } }));
      const updated = await prisma.liveCart.update({
        where: { id: cart.id },
        data: {
          ...(d.buyer !== undefined ? { buyer: d.buyer.replace(/^@/, "") } : {}),
          ...(buyerPhone !== undefined && buyerPhone !== cart.buyerPhone ? { buyerPhone, invitedAt: null, inviteError: null } : {}),
          ...(d.items && priced ? { items: JSON.stringify(d.items), amount: priced.amount } : {}),
          ...(d.status !== undefined ? { status: d.status } : {}),
          ...(taken ? { code: await newLiveCode(prisma) } : {}),
        },
      });
      res.json(view(await invite(updated)));
    } catch (e) {
      fail(res, e);
    }
  });

  // Rapport de fin de live : ventes commandées, paniers en attente (avec ou sans numéro), annulés.
  router.get("/sessions/:id/report", async (req, res) => {
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, ...key(res) } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    const carts = (await prisma.liveCart.findMany({ where: { sessionId: s.id }, orderBy: { createdAt: "asc" } })).map(view);
    const comments = await prisma.liveComment.findMany({ where: { sessionId: s.id }, orderBy: { seq: "asc" }, take: 2000 });
    const prospects = liveProspects(comments, carts).map((p) => {
      const done = comments.filter((c) => c.buyer === p.buyer && c.contactedAt).at(-1);
      return { ...p, contactedAt: done?.contactedAt ?? null };
    });
    res.json({ session: { ...s, itemIds: parseIds(s.itemIds) }, ...liveReport(carts), prospects });
  });

  // Acheteur contacté en message privé TikTok (ou remis à contacter), depuis le rapport du vendeur : noté sur ses
  // paniers et ses commentaires du live (décision de Rachade, 12 déc. 2026).
  router.post("/sessions/:id/contacted", async (req, res) => {
    const parsed = z.object({ buyer: z.string().trim().min(1).max(60), done: z.boolean().default(true) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, ...key(res) }, select: { id: true } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    const where = { sessionId: s.id, buyer: parsed.data.buyer.replace(/^@/, "") };
    const data = parsed.data.done ? { contactedAt: new Date(), contactedBy: "vendeur" } : { contactedAt: null, contactedBy: null };
    const [carts, comments] = await Promise.all([prisma.liveCart.updateMany({ where, data }), prisma.liveComment.updateMany({ where, data })]);
    if (!carts.count && !comments.count) {
      res.status(404).json({ error: "Acheteur introuvable" });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
