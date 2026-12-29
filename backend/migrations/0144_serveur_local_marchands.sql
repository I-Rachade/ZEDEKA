-- Marchands sur le serveur local (29 décembre 2026) : le compte du marchand (connexion par code PIN, sans SMS ni
-- Internet), sa boutique, son stock et sa caisse sont notés dans le journal de synchronisation, comme les tables des
-- restaurants (src/sync/scope.ts, src/sync/triggers.ts). Seulement pour les marchands qui ont un serveur local.
-- Migration additive : des déclencheurs nouveaux, aucune donnée touchée.

CREATE TRIGGER IF NOT EXISTS "SyncLog_Customer_insert" AFTER INSERT ON "Customer"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = (SELECT "id" FROM "Merchant" WHERE "customerId" = NEW."id"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "id" FROM "Merchant" WHERE "customerId" = NEW."id"), 'Customer', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Customer_update" AFTER UPDATE ON "Customer"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = (SELECT "id" FROM "Merchant" WHERE "customerId" = NEW."id"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "id" FROM "Merchant" WHERE "customerId" = NEW."id"), 'Customer', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Customer_delete" AFTER DELETE ON "Customer"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = (SELECT "id" FROM "Merchant" WHERE "customerId" = OLD."id"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "id" FROM "Merchant" WHERE "customerId" = OLD."id"), 'Customer', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Merchant_insert" AFTER INSERT ON "Merchant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."id")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."id", 'Merchant', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Merchant_update" AFTER UPDATE ON "Merchant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."id")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."id", 'Merchant', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Merchant_delete" AFTER DELETE ON "Merchant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = OLD."id")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."id", 'Merchant', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_StockItem_insert" AFTER INSERT ON "StockItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."merchantId", 'StockItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_StockItem_update" AFTER UPDATE ON "StockItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."merchantId", 'StockItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_StockItem_delete" AFTER DELETE ON "StockItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = OLD."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."merchantId", 'StockItem', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_StockMovement_insert" AFTER INSERT ON "StockMovement"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."merchantId", 'StockMovement', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_StockMovement_update" AFTER UPDATE ON "StockMovement"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."merchantId", 'StockMovement', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_StockMovement_delete" AFTER DELETE ON "StockMovement"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = OLD."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."merchantId", 'StockMovement', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_PosSale_insert" AFTER INSERT ON "PosSale"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."merchantId", 'PosSale', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_PosSale_update" AFTER UPDATE ON "PosSale"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = NEW."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."merchantId", 'PosSale', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_PosSale_delete" AFTER DELETE ON "PosSale"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "merchantId" = OLD."merchantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."merchantId", 'PosSale', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
