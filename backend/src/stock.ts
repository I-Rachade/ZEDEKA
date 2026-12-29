import type { PrismaClient } from "@prisma/client";
import { useRecipes } from "./kitchenStock.js";
import { noteSales } from "./menuStock.js";
import { stampOnce } from "./orderTrack.js";

// Stock facultatif d'un plat ou d'un article : retiré à la commande, sans jamais passer sous zéro, même si deux
// clients commandent le dernier en même temps. Rend ce qui a été pris si la commande n'est finalement pas créée.

export class OutOfStock extends Error {}

const kitchenWarn = (e: unknown) => console.warn("stock de cuisine : ingrédients pas retirés", e instanceof Error ? e.message : e);

type Line = { menuItemId: string; quantity: number };
type Item = { id: string; name: string; stock?: number | null };

export async function takeStock(prisma: PrismaClient, lines: Line[], items: Item[]): Promise<() => Promise<void>> {
  const wanted = new Map<string, number>();
  for (const l of lines) wanted.set(l.menuItemId, (wanted.get(l.menuItemId) ?? 0) + l.quantity);
  const taken: [string, number][] = [];
  const restore = async () => {
    for (const [id, qty] of taken) await prisma.menuItem.update({ where: { id }, data: { stock: { increment: qty } } }).catch(() => {});
    if (noted) await noteSales(prisma, taken, "SALE_CANCEL", null).catch(() => {});
    if (cooked) await useRecipes(prisma, [...wanted], "SALE_CANCEL", "Commande pas créée").catch(() => {});
  };
  let noted = false;
  let cooked = false;
  for (const item of items) {
    const qty = wanted.get(item.id);
    if (!qty || item.stock == null) continue;
    const { count } = await prisma.menuItem.updateMany({ where: { id: item.id, stock: { gte: qty } }, data: { stock: { decrement: qty } } });
    if (!count) {
      await restore();
      throw new OutOfStock(`« ${item.name} » n'est plus disponible en quantité suffisante`);
    }
    taken.push([item.id, qty]);
  }
  // Mouvements de stock (src/menuStock.ts) : la vente part aussi vers le serveur local ou le cloud.
  await noteSales(prisma, taken, "SALE", null);
  noted = true;
  // Stock de cuisine (recettes, src/kitchenStock.ts) : les ingrédients des plats sortent tout seuls. Jamais bloquant :
  // une erreur ici ne coûte pas la vente (l'inventaire corrigera le stock de cuisine).
  cooked = await useRecipes(prisma, [...wanted], "SALE").then(
    () => true,
    (e) => (kitchenWarn(e), false),
  );
  return restore;
}

// Commande annulée : le stock pris à la création est rendu (audit du 15 décembre 2026 ; avant, il restait perdu).
// Une seule fois par commande (OrderTrack.stockRestoredAt), quel que soit le chemin d'annulation. Seuls les plats
// qui ont un stock suivi (stock non nul) sont rendus : les autres n'ont rien perdu à la commande.
export async function restoreOrderStock(prisma: PrismaClient, orderId: string, now = new Date()): Promise<number> {
  if (!(await stampOnce(prisma, orderId, "stockRestoredAt", now))) return 0;
  const lines = await prisma.orderItem.findMany({ where: { orderId }, select: { menuItemId: true, quantity: true } });
  const wanted = new Map<string, number>();
  for (const l of lines) wanted.set(l.menuItemId, (wanted.get(l.menuItemId) ?? 0) + l.quantity);
  let restored = 0;
  const back: [string, number][] = [];
  for (const [id, qty] of wanted) {
    const { count } = await prisma.menuItem.updateMany({ where: { id, stock: { not: null } }, data: { stock: { increment: qty } } });
    if (count) {
      restored += qty;
      back.push([id, qty]);
    }
  }
  await noteSales(prisma, back, "SALE_CANCEL", orderId);
  await useRecipes(prisma, [...wanted], "SALE_CANCEL", "Commande annulée").catch(kitchenWarn);
  return restored;
}
