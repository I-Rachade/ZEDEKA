-- Stock complet des restaurants et boutiques (29 décembre 2026, choix de Rachade : « stock des articles vendus ») :
-- prix d'achat et seuil d'alerte des plats et articles, journal des mouvements (entrées, pertes, inventaires, ventes)
-- synchronisé avec les serveurs locaux (src/menuStock.ts, src/sync/scope.ts). Marchands : prix d'achat des articles et
-- des entrées de marchandise.
-- Migration additive : colonnes et table nouvelles, aucune donnée touchée.
-- Module « Stock des articles vendus », allumé par l'équipe dans le backoffice.
ALTER TABLE "Restaurant" ADD COLUMN "stockEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "MenuItem" ADD COLUMN "costPrice" INTEGER;
ALTER TABLE "MenuItem" ADD COLUMN "stockAlertAt" INTEGER;
ALTER TABLE "StockItem" ADD COLUMN "costPrice" INTEGER;
ALTER TABLE "StockMovement" ADD COLUMN "unitCost" INTEGER;

CREATE TABLE "MenuStockMove" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "stockAfter" INTEGER,
    "unitCost" INTEGER,
    "note" TEXT,
    "by" TEXT,
    "orderId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MenuStockMove_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MenuStockMove_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MenuStockMove_restaurantId_createdAt_idx" ON "MenuStockMove"("restaurantId", "createdAt");
CREATE INDEX "MenuStockMove_menuItemId_createdAt_idx" ON "MenuStockMove"("menuItemId", "createdAt");

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuStockMove_insert" AFTER INSERT ON "MenuStockMove"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'MenuStockMove', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuStockMove_update" AFTER UPDATE ON "MenuStockMove"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'MenuStockMove', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuStockMove_delete" AFTER DELETE ON "MenuStockMove"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'MenuStockMove', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
