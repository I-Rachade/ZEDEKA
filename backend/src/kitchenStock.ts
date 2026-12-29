import type { PrismaClient } from "@prisma/client";
import { HttpError } from "./routes/adminWrite.js";

// Stock de cuisine (module kitchenStockEnabled), étape 1 du plan du 29 décembre 2026 : les ingrédients (huile, œufs,
// farine, spaghetti…) et leurs mouvements, sans recettes.
// - Achat : entre en stock, avec le prix payé et le fournisseur.
// - Sortie vers la cuisine : ce qu'on donne au cuisinier. Perte : abîmé, périmé, renversé.
// - Inventaire : quantité comptée, l'écart est gardé.
// Comme pour les articles vendus (src/menuStock.ts), le serveur local et le cloud s'échangent les mouvements, jamais la
// quantité : chacun applique ceux de l'autre (applyIngredientMove). Le premier mouvement (START) fixe la quantité de
// départ ; les autres l'augmentent ou la diminuent.

export const UNITS = ["kg", "L", "piece"] as const;
export type Unit = (typeof UNITS)[number];
export const MOVE_KINDS = ["PURCHASE", "KITCHEN", "LOSS", "INVENTORY", "ADJUST"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export type MoveInput = {
  kind: MoveKind;
  quantity?: number; // en unités (kg, L, pièces)
  packs?: number; // ou en conditionnements (2 sacs)
  counted?: number; // inventaire : quantité comptée
  unitCost?: number | null; // achat : prix d'une unité
  totalCost?: number | null; // achat : montant payé
  supplier?: string | null;
  note?: string | null;
};

// Quantités au millième (grammes, millilitres) : évite les 0,30000000000000004.
export const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function isLowIngredient(i: { quantity: number; alertAt: number | null }) {
  return i.quantity <= 0 || (i.alertAt !== null && i.quantity <= i.alertAt);
}

export function deltaOfMove(move: MoveInput, current: number, packSize: number | null): number {
  const raw = move.packs != null && packSize ? move.packs * packSize : (move.quantity ?? 0);
  const q = Math.abs(raw);
  if (move.kind === "PURCHASE") return round3(q);
  if (move.kind === "KITCHEN" || move.kind === "LOSS") return round3(-q);
  if (move.kind === "INVENTORY") return round3((move.counted ?? current) - current);
  return round3(raw);
}

type IngredientInput = { name: string; unit: Unit; quantity?: number; alertAt?: number | null; costPrice?: number | null; packLabel?: string | null; packSize?: number | null };

// Nouvel ingrédient, avec sa quantité de départ (mouvement START, qui la fixe des deux côtés de la synchro).
export async function createIngredient(prisma: PrismaClient, restaurantId: string, input: IngredientInput, by: string | null) {
  const start = round3(Math.max(0, input.quantity ?? 0));
  const ingredient = await prisma.ingredient.create({
    data: {
      restaurantId,
      name: input.name.trim(),
      unit: input.unit,
      quantity: start,
      alertAt: input.alertAt ?? null,
      costPrice: input.costPrice ?? null,
      packLabel: input.packLabel?.trim() || null,
      packSize: input.packSize ?? null,
    },
  });
  await prisma.ingredientMove.create({ data: { restaurantId, ingredientId: ingredient.id, kind: "START", quantity: start, stockAfter: start, by, note: "Stock de départ" } });
  return ingredient;
}

// Achat, sortie, perte, inventaire ou correction. Une sortie ou une perte ne descend pas sous zéro : il faut d'abord
// faire l'inventaire (ce qui reste vraiment).
export async function recordIngredientMove(prisma: PrismaClient, restaurantId: string, ingredientId: string, move: MoveInput, by: string | null) {
  const ing = await prisma.ingredient.findFirst({ where: { id: ingredientId, restaurantId }, select: { id: true, quantity: true, packSize: true, packLabel: true, costPrice: true } });
  if (!ing) throw new HttpError(404, "Ingrédient introuvable");
  const delta = deltaOfMove(move, ing.quantity, ing.packSize);
  if (move.kind !== "INVENTORY" && delta === 0) throw new HttpError(400, "Indiquez une quantité");
  const out = delta < 0 && move.kind !== "INVENTORY";
  const qty = Math.abs(delta);
  // Prix d'une unité : donné, ou tiré du montant payé.
  const unitCost =
    move.kind === "PURCHASE" ? (move.unitCost ?? (move.totalCost != null && qty > 0 ? Math.round(move.totalCost / qty) : null)) : null;
  const totalCost = move.kind === "PURCHASE" ? (move.totalCost ?? (unitCost != null ? Math.round(unitCost * qty) : null)) : null;
  const { count } = await prisma.ingredient.updateMany({
    where: { id: ing.id, ...(out ? { quantity: { gte: qty - 0.0005 } } : {}) },
    data: { quantity: { increment: delta }, ...(unitCost != null ? { costPrice: unitCost } : {}) },
  });
  if (!count) throw new HttpError(409, "Il n'en reste pas assez : faites d'abord l'inventaire");
  const after = await prisma.ingredient.findUniqueOrThrow({ where: { id: ing.id } });
  const fixed = round3(after.quantity);
  if (fixed !== after.quantity) await prisma.ingredient.update({ where: { id: ing.id }, data: { quantity: fixed } });
  const packsNote = move.packs != null && ing.packSize ? `${move.packs} ${ing.packLabel ?? "conditionnement"}(s)` : null;
  const created = await prisma.ingredientMove.create({
    data: {
      restaurantId,
      ingredientId: ing.id,
      kind: move.kind,
      quantity: delta,
      stockAfter: fixed,
      unitCost,
      totalCost,
      supplier: move.kind === "PURCHASE" ? move.supplier?.trim() || null : null,
      note: move.note?.trim() || (move.kind === "INVENTORY" ? `Compté : ${move.counted}` : packsNote),
      by,
    },
  });
  return { move: created, ingredient: { ...after, quantity: fixed, low: isLowIngredient({ quantity: fixed, alertAt: after.alertAt }) } };
}

// Mouvement reçu de l'autre côté de la synchro : son effet sur la quantité, une seule fois, à sa première arrivée.
export function applyIngredientMove(move: { ingredientId: unknown; kind: unknown; quantity: unknown; stockAfter: unknown }): { sql: string; params: unknown[] } {
  if (move.kind === "START") return { sql: `UPDATE "Ingredient" SET "quantity" = ? WHERE "id" = ?`, params: [Number(move.stockAfter ?? move.quantity ?? 0), move.ingredientId] };
  return { sql: `UPDATE "Ingredient" SET "quantity" = ROUND("quantity" + ?, 3) WHERE "id" = ?`, params: [Number(move.quantity ?? 0), move.ingredientId] };
}

// Recettes (étape 2, facultative plat par plat) : quantités d'ingrédients pour une portion.
export type RecipeInput = { ingredientId: string; quantity: number }[];

// Remplace la recette d'un plat (liste vide : le plat n'a plus de recette).
export async function setRecipe(prisma: PrismaClient, restaurantId: string, menuItemId: string, lines: RecipeInput) {
  const item = await prisma.menuItem.findFirst({ where: { id: menuItemId, restaurantId }, select: { id: true } });
  if (!item) throw new HttpError(404, "Plat introuvable");
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.ingredientId, round3((merged.get(l.ingredientId) ?? 0) + l.quantity));
  const known = await prisma.ingredient.findMany({ where: { restaurantId, id: { in: [...merged.keys()] } }, select: { id: true } });
  if (known.length !== merged.size) throw new HttpError(400, "Ingrédient introuvable");
  const existing = await prisma.recipeLine.findMany({ where: { menuItemId } });
  // Lignes gardées modifiées sur place (pas effacées puis recréées) : la synchro n'échange que ce qui a changé.
  for (const line of existing) {
    const q = merged.get(line.ingredientId);
    if (q === undefined || q <= 0) await prisma.recipeLine.delete({ where: { id: line.id } });
    else if (q !== line.quantity) await prisma.recipeLine.update({ where: { id: line.id }, data: { quantity: q } });
    merged.delete(line.ingredientId);
  }
  for (const [ingredientId, quantity] of merged) if (quantity > 0) await prisma.recipeLine.create({ data: { restaurantId, menuItemId, ingredientId, quantity } });
  return prisma.recipeLine.findMany({ where: { menuItemId }, orderBy: { createdAt: "asc" } });
}

// Plats vendus (ou rendus à l'annulation) : leurs ingrédients sortent du stock de cuisine (ou y reviennent), un
// mouvement par ingrédient. Jamais bloquant : une vente passe même si le stock compté est à zéro (il sera corrigé à
// l'inventaire, et l'écart montrera ce qui manquait).
export async function useRecipes(prisma: PrismaClient, lines: [string, number][], kind: "SALE" | "SALE_CANCEL", note: string | null = null) {
  if (!lines.length) return 0;
  const recipe = await prisma.recipeLine.findMany({ where: { menuItemId: { in: lines.map(([id]) => id) } }, select: { restaurantId: true, menuItemId: true, ingredientId: true, quantity: true } });
  if (!recipe.length) return 0;
  const sold = new Map(lines);
  const per = new Map<string, { restaurantId: string; quantity: number }>();
  for (const r of recipe) {
    const q = (sold.get(r.menuItemId) ?? 0) * r.quantity;
    const cur = per.get(r.ingredientId) ?? { restaurantId: r.restaurantId, quantity: 0 };
    cur.quantity = round3(cur.quantity + q);
    per.set(r.ingredientId, cur);
  }
  let n = 0;
  for (const [ingredientId, { restaurantId, quantity }] of per) {
    if (!quantity) continue;
    const delta = kind === "SALE" ? -quantity : quantity;
    await prisma.$executeRawUnsafe(`UPDATE "Ingredient" SET "quantity" = ROUND("quantity" + ?, 3) WHERE "id" = ?`, delta, ingredientId);
    const after = await prisma.ingredient.findUnique({ where: { id: ingredientId }, select: { quantity: true } });
    await prisma.ingredientMove.create({ data: { restaurantId, ingredientId, kind, quantity: delta, stockAfter: after?.quantity ?? null, note } });
    n++;
  }
  return n;
}

// Coût de revient d'une portion de chaque plat qui a une recette, au dernier prix d'achat des ingrédients.
export async function recipeCosts(prisma: PrismaClient, restaurantId: string) {
  const lines = await prisma.recipeLine.findMany({
    where: { restaurantId },
    select: { id: true, menuItemId: true, ingredientId: true, quantity: true, ingredient: { select: { name: true, unit: true, costPrice: true } }, menuItem: { select: { name: true, price: true } } },
  });
  const dishes = new Map<string, { menuItemId: string; name: string; price: number; cost: number; missingPrice: boolean; lines: { id: string; ingredientId: string; name: string; unit: string; quantity: number; cost: number | null }[] }>();
  for (const l of lines) {
    const d = dishes.get(l.menuItemId) ?? { menuItemId: l.menuItemId, name: l.menuItem.name, price: l.menuItem.price, cost: 0, missingPrice: false, lines: [] };
    const cost = l.ingredient.costPrice == null ? null : Math.round(l.quantity * l.ingredient.costPrice);
    if (cost == null) d.missingPrice = true;
    d.cost += cost ?? 0;
    d.lines.push({ id: l.id, ingredientId: l.ingredientId, name: l.ingredient.name, unit: l.ingredient.unit, quantity: l.quantity, cost });
    dishes.set(l.menuItemId, d);
  }
  return [...dishes.values()]
    .map((d) => ({ ...d, margin: d.price > 0 ? Math.round(((d.price - d.cost) / d.price) * 100) : null }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

const DAY = 86_400_000;

// Bilan d'une période : par ingrédient, ce qui est entré, sorti, perdu et l'écart d'inventaire, en quantité et en
// FCFA (au prix d'achat) ; par jour, le coût de ce qui est parti en cuisine à côté des ventes du jour.
export async function kitchenReport(prisma: PrismaClient, restaurantId: string, from: Date, to: Date) {
  const [ingredients, moves, orders] = await Promise.all([
    prisma.ingredient.findMany({ where: { restaurantId }, select: { id: true, name: true, unit: true, costPrice: true } }),
    prisma.ingredientMove.findMany({
      where: { restaurantId, createdAt: { gte: from, lt: to }, kind: { in: [...MOVE_KINDS, "SALE", "SALE_CANCEL"] } },
      select: { ingredientId: true, kind: true, quantity: true, unitCost: true, totalCost: true, createdAt: true },
    }),
    prisma.order.findMany({ where: { restaurantId, createdAt: { gte: from, lt: to }, status: { not: "CANCELLED" } }, select: { subtotal: true, createdAt: true } }),
  ]);
  const cost = new Map(ingredients.map((i) => [i.id, i.costPrice ?? 0]));
  type Line = { purchased: number; purchaseCost: number; kitchen: number; sold: number; lost: number; gap: number };
  const per = new Map<string, Line>();
  const days = new Map<string, { kitchenCost: number; soldCost: number; lossCost: number; purchaseCost: number; sales: number }>();
  const dayOf = (d: Date) => d.toISOString().slice(0, 10);
  const day = (d: Date) => {
    const k = dayOf(d);
    if (!days.has(k)) days.set(k, { kitchenCost: 0, soldCost: 0, lossCost: 0, purchaseCost: 0, sales: 0 });
    return days.get(k)!;
  };
  for (let t = from.getTime(); t < to.getTime(); t += DAY) day(new Date(t));
  for (const m of moves) {
    const line = per.get(m.ingredientId) ?? { purchased: 0, purchaseCost: 0, kitchen: 0, sold: 0, lost: 0, gap: 0 };
    const value = Math.round(Math.abs(m.quantity) * (cost.get(m.ingredientId) ?? 0));
    if (m.kind === "PURCHASE") {
      line.purchased += m.quantity;
      line.purchaseCost += m.totalCost ?? value;
      day(m.createdAt).purchaseCost += m.totalCost ?? value;
    } else if (m.kind === "KITCHEN") {
      line.kitchen += -m.quantity;
      day(m.createdAt).kitchenCost += value;
    } else if (m.kind === "SALE" || m.kind === "SALE_CANCEL") {
      // Plats vendus, d'après les recettes : la consommation « théorique ».
      line.sold += -m.quantity;
      day(m.createdAt).soldCost += m.kind === "SALE" ? value : -value;
    } else if (m.kind === "LOSS") {
      line.lost += -m.quantity;
      day(m.createdAt).lossCost += value;
    } else if (m.kind === "INVENTORY") line.gap += m.quantity;
    per.set(m.ingredientId, line);
  }
  for (const o of orders) day(o.createdAt).sales += o.subtotal;
  const lines = ingredients
    .filter((i) => per.has(i.id))
    .map((i) => {
      const l = per.get(i.id)!;
      const unit = i.costPrice ?? 0;
      return {
        id: i.id,
        name: i.name,
        unit: i.unit,
        purchased: round3(l.purchased),
        purchaseCost: l.purchaseCost,
        kitchen: round3(l.kitchen),
        kitchenCost: Math.round(l.kitchen * unit),
        sold: round3(l.sold),
        soldCost: Math.round(l.sold * unit),
        lost: round3(l.lost),
        lossCost: Math.round(l.lost * unit),
        gap: round3(l.gap),
        gapCost: Math.round(l.gap * unit),
      };
    })
    .sort((a, b) => b.kitchenCost + b.soldCost - (a.kitchenCost + a.soldCost));
  const daily = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({ date, ...d }));
  const total = daily.reduce(
    (s, d) => ({ kitchenCost: s.kitchenCost + d.kitchenCost, soldCost: s.soldCost + d.soldCost, lossCost: s.lossCost + d.lossCost, purchaseCost: s.purchaseCost + d.purchaseCost, sales: s.sales + d.sales }),
    { kitchenCost: 0, soldCost: 0, lossCost: 0, purchaseCost: 0, sales: 0 },
  );
  return { from: from.toISOString(), to: to.toISOString(), lines, daily, total, gapCost: lines.reduce((s, l) => s + l.gapCost, 0) };
}
