import { applyIngredientMove } from "../kitchenStock.js";
import { applyShopMove } from "../logistics.js";
import { applyStockMove } from "../menuStock.js";
import type { Row } from "./rows.js";

// Effet d'une ligne de mouvement reçue pour la première fois (synchronisation) : SQL à jouer en plus de son insertion.
// Un mouvement de stock déplace le stock de son article (DELTA_FIELDS, src/sync/scope.ts).
export function effectOf(model: string, row: Row): { sql: string; params: unknown[] } | null {
  if (model === "MenuStockMove") return applyStockMove(row as Parameters<typeof applyStockMove>[0]);
  if (model === "StockMovement") return applyShopMove(row as Parameters<typeof applyShopMove>[0]);
  if (model === "IngredientMove") return applyIngredientMove(row as Parameters<typeof applyIngredientMove>[0]);
  return null;
}
