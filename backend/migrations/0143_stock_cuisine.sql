-- Stock de cuisine (29 décembre 2026, étape 1 du plan validé par Rachade) : module à activer par commerce, ingrédients
-- (huile, œufs, farine…) et leurs mouvements (achat, sortie vers la cuisine, perte, inventaire), synchronisés avec les
-- serveurs locaux (src/kitchenStock.ts, src/sync/scope.ts).
-- Migration additive : une colonne et deux tables nouvelles, aucune donnée touchée.

ALTER TABLE "Restaurant" ADD COLUMN "kitchenStockEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Ingredient" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" REAL NOT NULL DEFAULT 0,
    "alertAt" REAL,
    "costPrice" INTEGER,
    "packLabel" TEXT,
    "packSize" REAL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Ingredient_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "Ingredient_restaurantId_name_idx" ON "Ingredient"("restaurantId", "name");

CREATE TABLE "IngredientMove" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "quantity" REAL NOT NULL,
    "stockAfter" REAL,
    "unitCost" INTEGER,
    "totalCost" INTEGER,
    "supplier" TEXT,
    "note" TEXT,
    "by" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "IngredientMove_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "IngredientMove_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "IngredientMove_restaurantId_createdAt_idx" ON "IngredientMove"("restaurantId", "createdAt");
CREATE INDEX "IngredientMove_ingredientId_createdAt_idx" ON "IngredientMove"("ingredientId", "createdAt");

CREATE TRIGGER IF NOT EXISTS "SyncLog_Ingredient_insert" AFTER INSERT ON "Ingredient"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'Ingredient', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Ingredient_update" AFTER UPDATE ON "Ingredient"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'Ingredient', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Ingredient_delete" AFTER DELETE ON "Ingredient"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'Ingredient', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_IngredientMove_insert" AFTER INSERT ON "IngredientMove"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'IngredientMove', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_IngredientMove_update" AFTER UPDATE ON "IngredientMove"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'IngredientMove', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_IngredientMove_delete" AFTER DELETE ON "IngredientMove"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'IngredientMove', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
