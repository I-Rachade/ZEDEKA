-- Recettes du stock de cuisine (29 décembre 2026, étape 2 du plan validé par Rachade, facultative plat par plat) :
-- quantité de chaque ingrédient pour une portion ; chaque plat vendu retire ses ingrédients (src/kitchenStock.ts).
-- Synchronisées avec les serveurs locaux (src/sync/scope.ts).
-- Migration additive : une table nouvelle et ses déclencheurs, aucune donnée touchée.

CREATE TABLE "RecipeLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantity" REAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "RecipeLine_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecipeLine_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecipeLine_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "RecipeLine_restaurantId_idx" ON "RecipeLine"("restaurantId");
CREATE INDEX "RecipeLine_menuItemId_idx" ON "RecipeLine"("menuItemId");

CREATE TRIGGER IF NOT EXISTS "SyncLog_RecipeLine_insert" AFTER INSERT ON "RecipeLine"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RecipeLine', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RecipeLine_update" AFTER UPDATE ON "RecipeLine"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RecipeLine', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RecipeLine_delete" AFTER DELETE ON "RecipeLine"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'RecipeLine', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
