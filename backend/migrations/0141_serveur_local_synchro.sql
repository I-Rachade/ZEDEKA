-- Restaurant hors ligne, phase 2 (29 décembre 2026) : synchronisation des serveurs locaux (restaurant, boutique ou marchand) avec le cloud
-- (serveur-local/README.md). BoxDevice : serveurs locaux appairés, chacun à un restaurant ou à un marchand (jeton haché, code d'appairage). SyncLog : journal des
-- changements des tables synchronisées, rempli par les déclencheurs ci-dessous (générés par src/sync/triggers.ts).
-- SyncReceipt : changements déjà reçus d'un serveur local (un lot renvoyé ne s'applique pas deux fois).
-- Migration additive : trois tables et des déclencheurs qui n'écrivent que dans SyncLog, aucune donnée touchée.
CREATE TABLE "BoxDevice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT,
    "merchantId" TEXT,
    "name" TEXT NOT NULL DEFAULT 'Serveur local',
    "tokenHash" TEXT,
    "pairingCode" TEXT,
    "pairingExpiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pairedAt" DATETIME,
    "lastSeenAt" DATETIME,
    "lastPushAt" DATETIME,
    "lastPullAt" DATETIME,
    "pending" INTEGER NOT NULL DEFAULT 0,
    "schemaVersion" TEXT,
    "version" TEXT,
    "clockSkewMs" INTEGER NOT NULL DEFAULT 0,
    "revokedAt" DATETIME,
    CONSTRAINT "BoxDevice_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BoxDevice_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BoxDevice_tokenHash_key" ON "BoxDevice"("tokenHash");
CREATE UNIQUE INDEX "BoxDevice_pairingCode_key" ON "BoxDevice"("pairingCode");
CREATE INDEX "BoxDevice_restaurantId_idx" ON "BoxDevice"("restaurantId");
CREATE INDEX "BoxDevice_merchantId_idx" ON "BoxDevice"("merchantId");

CREATE TABLE "SyncLog" (
    "seq" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ownerId" TEXT,
    "model" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "at" TEXT NOT NULL
);
CREATE INDEX "SyncLog_ownerId_seq_idx" ON "SyncLog"("ownerId", "seq");
CREATE INDEX "SyncLog_model_rowId_idx" ON "SyncLog"("model", "rowId");

CREATE TABLE "SyncReceipt" (
    "changeId" TEXT NOT NULL PRIMARY KEY,
    "boxId" TEXT NOT NULL,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SyncReceipt_receivedAt_idx" ON "SyncReceipt"("receivedAt");

CREATE TRIGGER IF NOT EXISTS "SyncLog_Zone_insert" AFTER INSERT ON "Zone"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" IS NOT NULL)
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NULL, 'Zone', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Zone_update" AFTER UPDATE ON "Zone"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" IS NOT NULL)
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NULL, 'Zone', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Zone_delete" AFTER DELETE ON "Zone"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" IS NOT NULL)
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NULL, 'Zone', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Restaurant_insert" AFTER INSERT ON "Restaurant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."id")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."id", 'Restaurant', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Restaurant_update" AFTER UPDATE ON "Restaurant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."id")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."id", 'Restaurant', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Restaurant_delete" AFTER DELETE ON "Restaurant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."id")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."id", 'Restaurant', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantStaff_insert" AFTER INSERT ON "RestaurantStaff"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RestaurantStaff', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantStaff_update" AFTER UPDATE ON "RestaurantStaff"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RestaurantStaff', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantStaff_delete" AFTER DELETE ON "RestaurantStaff"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'RestaurantStaff', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuItem_insert" AFTER INSERT ON "MenuItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'MenuItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuItem_update" AFTER UPDATE ON "MenuItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'MenuItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuItem_delete" AFTER DELETE ON "MenuItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'MenuItem', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuVariant_insert" AFTER INSERT ON "MenuVariant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "MenuItem" WHERE "id" = NEW."menuItemId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "MenuItem" WHERE "id" = NEW."menuItemId"), 'MenuVariant', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuVariant_update" AFTER UPDATE ON "MenuVariant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "MenuItem" WHERE "id" = NEW."menuItemId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "MenuItem" WHERE "id" = NEW."menuItemId"), 'MenuVariant', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_MenuVariant_delete" AFTER DELETE ON "MenuVariant"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "MenuItem" WHERE "id" = OLD."menuItemId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "MenuItem" WHERE "id" = OLD."menuItemId"), 'MenuVariant', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Addon_insert" AFTER INSERT ON "Addon"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'Addon', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Addon_update" AFTER UPDATE ON "Addon"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'Addon', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Addon_delete" AFTER DELETE ON "Addon"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'Addon', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableZone_insert" AFTER INSERT ON "TableZone"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'TableZone', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableZone_update" AFTER UPDATE ON "TableZone"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'TableZone', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableZone_delete" AFTER DELETE ON "TableZone"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'TableZone', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableZoneItem_insert" AFTER INSERT ON "TableZoneItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "TableZone" WHERE "id" = NEW."zoneId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "TableZone" WHERE "id" = NEW."zoneId"), 'TableZoneItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableZoneItem_update" AFTER UPDATE ON "TableZoneItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "TableZone" WHERE "id" = NEW."zoneId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "TableZone" WHERE "id" = NEW."zoneId"), 'TableZoneItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableZoneItem_delete" AFTER DELETE ON "TableZoneItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "TableZone" WHERE "id" = OLD."zoneId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "TableZone" WHERE "id" = OLD."zoneId"), 'TableZoneItem', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantTable_insert" AFTER INSERT ON "RestaurantTable"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RestaurantTable', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantTable_update" AFTER UPDATE ON "RestaurantTable"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RestaurantTable', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantTable_delete" AFTER DELETE ON "RestaurantTable"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'RestaurantTable', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Order_insert" AFTER INSERT ON "Order"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'Order', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Order_update" AFTER UPDATE ON "Order"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'Order', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_Order_delete" AFTER DELETE ON "Order"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'Order', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_OrderItem_insert" AFTER INSERT ON "OrderItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"), 'OrderItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_OrderItem_update" AFTER UPDATE ON "OrderItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"), 'OrderItem', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_OrderItem_delete" AFTER DELETE ON "OrderItem"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "Order" WHERE "id" = OLD."orderId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "Order" WHERE "id" = OLD."orderId"), 'OrderItem', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_OrderEdit_insert" AFTER INSERT ON "OrderEdit"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"), 'OrderEdit', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_OrderEdit_update" AFTER UPDATE ON "OrderEdit"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "Order" WHERE "id" = NEW."orderId"), 'OrderEdit', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_OrderEdit_delete" AFTER DELETE ON "OrderEdit"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = (SELECT "restaurantId" FROM "Order" WHERE "id" = OLD."orderId"))
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES ((SELECT "restaurantId" FROM "Order" WHERE "id" = OLD."orderId"), 'OrderEdit', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableCall_insert" AFTER INSERT ON "TableCall"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'TableCall', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableCall_update" AFTER UPDATE ON "TableCall"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'TableCall', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableCall_delete" AFTER DELETE ON "TableCall"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'TableCall', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableReservation_insert" AFTER INSERT ON "TableReservation"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'TableReservation', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableReservation_update" AFTER UPDATE ON "TableReservation"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'TableReservation', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_TableReservation_delete" AFTER DELETE ON "TableReservation"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'TableReservation', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantFeedback_insert" AFTER INSERT ON "RestaurantFeedback"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RestaurantFeedback', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantFeedback_update" AFTER UPDATE ON "RestaurantFeedback"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = NEW."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (NEW."restaurantId", 'RestaurantFeedback', NEW."id", 'UPSERT', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER IF NOT EXISTS "SyncLog_RestaurantFeedback_delete" AFTER DELETE ON "RestaurantFeedback"
WHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL AND "restaurantId" = OLD."restaurantId")
BEGIN
    INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (OLD."restaurantId", 'RestaurantFeedback', OLD."id", 'DELETE', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
