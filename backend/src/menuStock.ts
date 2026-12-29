import type { Prisma, PrismaClient } from "@prisma/client";
import { HttpError } from "./routes/adminWrite.js";

// Stock complet des plats et articles des restaurants et des boutiques (choix de Rachade du 29 décembre 2026 :
// « stock des articles vendus »). Le stock reste dans MenuItem.stock (vide : illimité), mais chaque variation a son
// mouvement (MenuStockMove) : entrée de marchandise, perte, inventaire, correction, vente, annulation.
// Le serveur local et le cloud s'échangent ces mouvements, jamais la quantité elle-même : chacun applique ceux de
// l'autre à son stock (applyStockMove), et les deux arrivent au même chiffre, même après une coupure.

export const MANUAL_KINDS = ["RECEIPT", "LOSS", "INVENTORY", "ADJUST"] as const;
export type ManualKind = (typeof MANUAL_KINDS)[number];
export type StockMoveKind = ManualKind | "SALE" | "SALE_CANCEL" | "TRACK" | "UNTRACK";

export type ManualMove = { kind: ManualKind; quantity?: number; counted?: number; unitCost?: number | null; note?: string | null };

type Db = PrismaClient | Prisma.TransactionClient;

export function isLowMenuStock(i: { stock: number | null; stockAlertAt: number | null }) {
  return i.stock !== null && (i.stock <= 0 || (i.stockAlertAt !== null && i.stock <= i.stockAlertAt));
}

// Variation du stock pour un mouvement noté à la main.
export function deltaOf(move: ManualMove, current: number): number {
  const q = Math.abs(move.quantity ?? 0);
  if (move.kind === "RECEIPT") return q;
  if (move.kind === "LOSS") return -q;
  if (move.kind === "INVENTORY") return (move.counted ?? current) - current;
  return move.quantity ?? 0;
}

// Entrée, perte, inventaire ou correction notée par le commerce. Jamais en dessous de zéro (sauf inventaire, qui
// constate). Renvoie le mouvement et le stock après.
export async function recordManualMove(prisma: PrismaClient, restaurantId: string, menuItemId: string, move: ManualMove, by: string | null) {
  const item = await prisma.menuItem.findFirst({ where: { id: menuItemId, restaurantId }, select: { id: true, stock: true } });
  if (!item) throw new HttpError(404, "Article introuvable");
  if (item.stock === null) throw new HttpError(409, "Le stock de cet article n'est pas suivi : indiquez d'abord une quantité");
  const delta = deltaOf(move, item.stock);
  if (move.kind !== "INVENTORY" && delta === 0) throw new HttpError(400, "Indiquez une quantité");
  const guard = delta < 0 && move.kind !== "INVENTORY" ? { stock: { gte: -delta } } : { stock: { not: null } };
  const { count } = await prisma.menuItem.updateMany({
    where: { id: item.id, ...guard },
    data: { stock: { increment: delta }, ...(move.kind === "RECEIPT" && move.unitCost != null ? { costPrice: move.unitCost } : {}) },
  });
  if (!count) throw new HttpError(409, "Stock insuffisant");
  const after = await prisma.menuItem.findUniqueOrThrow({ where: { id: item.id }, select: { stock: true } });
  return prisma.menuStockMove.create({
    data: {
      restaurantId,
      menuItemId: item.id,
      kind: move.kind,
      quantity: delta,
      stockAfter: after.stock,
      unitCost: move.kind === "RECEIPT" ? (move.unitCost ?? null) : null,
      note: move.note || (move.kind === "INVENTORY" ? `Compté : ${move.counted}` : null),
      by,
    },
  });
}

// Fiche du plat modifiée (quantité tapée dans la carte) : le changement devient un mouvement.
export async function noteStockEdit(prisma: Db, item: { id: string; restaurantId: string }, before: number | null, after: number | null, by: string | null) {
  if (before === after) return;
  const base = { restaurantId: item.restaurantId, menuItemId: item.id, by, stockAfter: after };
  if (before === null) await prisma.menuStockMove.create({ data: { ...base, kind: "TRACK", quantity: after ?? 0 } });
  else if (after === null) await prisma.menuStockMove.create({ data: { ...base, kind: "UNTRACK", quantity: -before } });
  else await prisma.menuStockMove.create({ data: { ...base, kind: "ADJUST", quantity: after - before, note: "Fiche modifiée" } });
}

// Modifie un plat ; si la quantité change, le mouvement est noté.
export async function updateMenuItem<T extends { stock?: number | null }>(prisma: PrismaClient, id: string, data: T, by: string | null) {
  const before = "stock" in data ? await prisma.menuItem.findUnique({ where: { id }, select: { stock: true } }) : null;
  const item = await prisma.menuItem.update({ where: { id }, data: data as Prisma.MenuItemUpdateInput });
  if (before) await noteStockEdit(prisma, item, before.stock, item.stock, by);
  return item;
}

// Ventes (ou ventes rendues) : un mouvement par plat suivi.
export async function noteSales(prisma: PrismaClient, lines: [string, number][], kind: "SALE" | "SALE_CANCEL", orderId: string | null) {
  if (!lines.length) return;
  const items = await prisma.menuItem.findMany({ where: { id: { in: lines.map(([id]) => id) } }, select: { id: true, restaurantId: true, stock: true } });
  const byId = new Map(items.map((i) => [i.id, i]));
  const data = lines
    .filter(([id]) => byId.has(id))
    .map(([id, qty]) => {
      const i = byId.get(id)!;
      return { restaurantId: i.restaurantId, menuItemId: id, kind, quantity: kind === "SALE" ? -qty : qty, stockAfter: i.stock, orderId };
    });
  if (data.length) await prisma.menuStockMove.createMany({ data });
}

// Mouvement reçu de l'autre côté (synchronisation) : son effet sur le stock du plat, en SQL. Appliqué une seule fois,
// quand le mouvement arrive pour la première fois.
export function applyStockMove(move: { menuItemId: unknown; kind: unknown; quantity: unknown; stockAfter: unknown }): { sql: string; params: unknown[] } {
  if (move.kind === "TRACK") return { sql: `UPDATE "MenuItem" SET "stock" = ? WHERE "id" = ?`, params: [Number(move.stockAfter ?? move.quantity ?? 0), move.menuItemId] };
  if (move.kind === "UNTRACK") return { sql: `UPDATE "MenuItem" SET "stock" = NULL WHERE "id" = ?`, params: [move.menuItemId] };
  return { sql: `UPDATE "MenuItem" SET "stock" = "stock" + ? WHERE "id" = ? AND "stock" IS NOT NULL`, params: [Number(move.quantity ?? 0), move.menuItemId] };
}
