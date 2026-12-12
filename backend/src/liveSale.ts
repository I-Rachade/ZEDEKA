// Vente en live (module en option, idée reprise de TackTack) : pendant son live TikTok, le commerce note chaque
// acheteur et ses articles dans l'onglet « Live » de son espace. Chaque panier reçoit un code (ZK1234) que le vendeur
// lit à l'antenne. Le client écrit ce code au WhatsApp de Zedeka : le robot reprend le panier, demande la position et
// crée une commande Zedeka livrée par un livreur Zedeka (src/whatsappFood.ts, liveStart).
//
// Étape 1 (décision de Rachade, 12 déc. 2026, 6 h 56) : saisie à la main, sans lecture automatique du live. Le robot
// répond sur le numéro de Zedeka. Tarif du module réglable par commerce : commission sur les ventes du live (10 % par
// défaut) ou forfait mensuel.

import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { firstError } from "./util.js";
import { normalizePhone } from "./customer.js";
import { optionGroups, requiredGroupsOf } from "./pricing.js";
import type { CatRestaurant, FoodLine, LiveCartFound } from "./whatsappFood.js";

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

// Commission prélevée sur une commande venue d'un panier de live : rien en forfait mensuel.
export const liveCommission = (terms: LiveTerms, subtotal: number) => (terms.mode === "FIXED" ? 0 : Math.round((subtotal * terms.commissionRate) / 100));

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
});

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

async function liveMenu(prisma: PrismaClient, restaurantId: string): Promise<MenuRow[]> {
  const rows = await prisma.menuItem.findMany({
    where: { restaurantId },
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
      const v = l.choices?.[i];
      if (!v || !g.values.includes(v)) throw new LiveError(400, `Choisissez « ${g.name} » pour « ${item.name} »`);
      return v;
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
  const r = await prisma.restaurant.findFirst({
    where: { id: cart.restaurantId, active: true, deletedAt: null, liveEnabled: true },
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

// Commande créée avec un code de live : le panier doit être ouvert, de ce commerce, et le module allumé.
export async function liveOrderTerms(
  prisma: PrismaClient,
  restaurant: { id: string; liveEnabled: boolean; liveFeeMode: string; liveCommissionRate: number; liveMonthlyFee: number | null },
  code: string,
  now: Date,
): Promise<{ cartId: string; terms: LiveTerms } | { error: string }> {
  if (!restaurant.liveEnabled) return { error: "La vente en live n'est pas activée pour ce commerce" };
  const cart = await prisma.liveCart.findFirst({
    where: { code, restaurantId: restaurant.id, status: "OPEN", createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } },
    select: { id: true },
  });
  if (!cart) return { error: `Panier ${code} introuvable ou déjà commandé` };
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

// ---------------------------------------------------------------------------------------------------------------
// Onglet « Live » de l'espace commerce (gérant et manageuse).

export function liveSaleRouter(prisma: PrismaClient, me: (res: Response) => string, opts: { whatsapp: () => Promise<string>; invite?: LiveInvite | null }) {
  const router = Router();
  const fail = (res: Response, e: unknown) => {
    if (e instanceof LiveError) res.status(e.status).json({ error: e.message });
    else throw e;
  };
  const view = <C extends { items: string }>(c: C) => ({ ...c, items: parseLines(c.items) });
  // Envoi du code par WhatsApp, une fois par panier, s'il a un numéro et qu'un modèle est configuré.
  const invite = async <C extends { id: string; code: string; buyerPhone: string | null; invitedAt: Date | null; status: string }>(cart: C): Promise<C> => {
    if (!opts.invite || !cart.buyerPhone || cart.invitedAt || cart.status !== "OPEN") return cart;
    const r = await prisma.restaurant.findUniqueOrThrow({ where: { id: (cart as unknown as { restaurantId: string }).restaurantId }, select: { name: true } });
    try {
      await opts.invite(cart.buyerPhone, { boutique: r.name, code: cart.code });
      return (await prisma.liveCart.update({ where: { id: cart.id }, data: { invitedAt: new Date(), inviteError: null } })) as unknown as C;
    } catch (e) {
      return (await prisma.liveCart.update({ where: { id: cart.id }, data: { inviteError: (e as Error).message.slice(0, 300) } })) as unknown as C;
    }
  };

  // Live en cours, ses paniers, les articles vendables et le tarif du module.
  router.get("/", async (_req, res) => {
    const id = me(res);
    const now = new Date();
    const [r, session, menu, whatsapp] = await Promise.all([
      prisma.restaurant.findUniqueOrThrow({ where: { id }, select: { liveFeeMode: true, liveCommissionRate: true, liveMonthlyFee: true } }),
      prisma.liveSession.findFirst({ where: { restaurantId: id, status: "OPEN" }, orderBy: { startedAt: "desc" } }),
      liveMenu(prisma, id),
      opts.whatsapp(),
    ]);
    // Paniers du live en cours, sinon ceux des dernières 48 heures (clients qui écrivent après le live).
    const carts = await prisma.liveCart.findMany({
      where: session ? { sessionId: session.id } : { restaurantId: id, createdAt: { gt: new Date(now.getTime() - LIVE_CART_TTL_MS) } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({
      terms: liveTermsOf(r),
      whatsapp,
      inviteReady: !!opts.invite,
      session: session ? { ...session, itemIds: parseIds(session.itemIds) } : null,
      carts: carts.map(view),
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
    const now = new Date();
    await prisma.liveSession.updateMany({ where: { restaurantId: me(res), status: "OPEN" }, data: { status: "CLOSED", endedAt: now } });
    const s = await prisma.liveSession.create({
      data: { restaurantId: me(res), title: parsed.data.title || null, tiktokHandle: parsed.data.tiktokHandle?.replace(/^@/, "") || null, itemIds: JSON.stringify(parsed.data.itemIds) },
    });
    res.status(201).json({ ...s, itemIds: parsed.data.itemIds });
  });

  // Articles du jour, titre : modifiables pendant le live.
  router.patch("/sessions/:id", async (req, res) => {
    const parsed = sessionInput.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, restaurantId: me(res) } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    const d = parsed.data;
    const updated = await prisma.liveSession.update({
      where: { id: s.id },
      data: {
        ...(d.title !== undefined ? { title: d.title || null } : {}),
        ...(d.tiktokHandle !== undefined ? { tiktokHandle: d.tiktokHandle.replace(/^@/, "") || null } : {}),
        ...(d.itemIds !== undefined ? { itemIds: JSON.stringify(d.itemIds) } : {}),
      },
    });
    res.json({ ...updated, itemIds: parseIds(updated.itemIds) });
  });

  // Fin du live : les paniers restent valables 48 heures.
  router.post("/sessions/:id/stop", async (req, res) => {
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, restaurantId: me(res) } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    const updated = await prisma.liveSession.update({ where: { id: s.id }, data: { status: "CLOSED", endedAt: s.endedAt ?? new Date() } });
    res.json({ ...updated, itemIds: parseIds(updated.itemIds) });
  });

  // Nouveau panier pour un acheteur du live : code ZK à lire à l'antenne.
  router.post("/carts", async (req, res) => {
    const parsed = cartInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const session = await prisma.liveSession.findFirst({ where: { restaurantId: me(res), status: "OPEN" }, orderBy: { startedAt: "desc" } });
      if (!session) throw new LiveError(409, "Lancez d'abord le live");
      const priced = priceLiveLines(parsed.data.items, await liveMenu(prisma, me(res)));
      const buyerPhone = buyerPhoneOf(parsed.data.buyerPhone, parsed.data.consent) ?? null;
      const cart = await prisma.liveCart.create({
        data: {
          sessionId: session.id,
          restaurantId: me(res),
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
    const cart = await prisma.liveCart.findFirst({ where: { id: req.params.id, restaurantId: me(res) } });
    if (!cart) {
      res.status(404).json({ error: "Panier introuvable" });
      return;
    }
    try {
      if (cart.status === "ORDERED") throw new LiveError(409, "Panier déjà commandé : il ne change plus");
      const d = parsed.data;
      const buyerPhone = buyerPhoneOf(d.buyerPhone, d.consent);
      const priced = d.items ? priceLiveLines(d.items, await liveMenu(prisma, me(res))) : null;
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
    const s = await prisma.liveSession.findFirst({ where: { id: req.params.id, restaurantId: me(res) } });
    if (!s) {
      res.status(404).json({ error: "Live introuvable" });
      return;
    }
    const carts = (await prisma.liveCart.findMany({ where: { sessionId: s.id }, orderBy: { createdAt: "asc" } })).map(view);
    res.json({ session: { ...s, itemIds: parseIds(s.itemIds) }, ...liveReport(carts) });
  });

  return router;
}
