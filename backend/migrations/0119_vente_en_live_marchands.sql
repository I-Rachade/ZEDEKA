-- Vente en live pour les marchands de colis (appli marchand) : module et tarif par marchand ; lives, paniers et
-- commentaires rattachés à un commerce OU à un marchand. SQLite ne rend pas une colonne facultative : les trois
-- tables du live sont reconstruites, leurs lignes recopiées telles quelles (aucune donnée supprimée ni changée ;
-- tables vides en production le 12 déc. 2026).
ALTER TABLE "Merchant" ADD COLUMN "liveEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Merchant" ADD COLUMN "liveFeeMode" TEXT NOT NULL DEFAULT 'COMMISSION';
ALTER TABLE "Merchant" ADD COLUMN "liveCommissionRate" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Merchant" ADD COLUMN "liveMonthlyFee" INTEGER;

PRAGMA defer_foreign_keys = true;

CREATE TABLE "LiveSession_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT,
    "merchantId" TEXT,
    "title" TEXT,
    "tiktokHandle" TEXT,
    "itemIds" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" DATETIME,
    "autoRead" BOOLEAN NOT NULL DEFAULT false,
    "phoneConsent" BOOLEAN NOT NULL DEFAULT false,
    "readerStatus" TEXT,
    "readerError" TEXT,
    "readerStartedAt" DATETIME,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "LiveSession_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LiveSession_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "LiveSession_new" ("id","restaurantId","title","tiktokHandle","itemIds","status","startedAt","endedAt","autoRead","phoneConsent","readerStatus","readerError","readerStartedAt","lastSeq")
  SELECT "id","restaurantId","title","tiktokHandle","itemIds","status","startedAt","endedAt","autoRead","phoneConsent","readerStatus","readerError","readerStartedAt","lastSeq" FROM "LiveSession";

CREATE TABLE "LiveCart_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "restaurantId" TEXT,
    "merchantId" TEXT,
    "code" TEXT NOT NULL,
    "buyer" TEXT NOT NULL,
    "buyerPhone" TEXT,
    "invitedAt" DATETIME,
    "inviteError" TEXT,
    "items" TEXT NOT NULL DEFAULT '[]',
    "amount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "orderId" TEXT,
    "orderCode" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LiveCart_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LiveSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "LiveCart_new" ("id","sessionId","restaurantId","code","buyer","buyerPhone","invitedAt","inviteError","items","amount","status","orderId","orderCode","source","createdAt","updatedAt")
  SELECT "id","sessionId","restaurantId","code","buyer","buyerPhone","invitedAt","inviteError","items","amount","status","orderId","orderCode","source","createdAt","updatedAt" FROM "LiveCart";

CREATE TABLE "LiveComment_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "restaurantId" TEXT,
    "merchantId" TEXT,
    "seq" INTEGER NOT NULL,
    "buyer" TEXT NOT NULL,
    "nickname" TEXT,
    "text" TEXT NOT NULL,
    "intent" TEXT NOT NULL DEFAULT 'OTHER',
    "items" TEXT NOT NULL DEFAULT '[]',
    "phone" TEXT,
    "analyzer" TEXT NOT NULL DEFAULT 'KEYWORDS',
    "cartId" TEXT,
    "action" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiveComment_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LiveSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "LiveComment_new" ("id","sessionId","restaurantId","seq","buyer","nickname","text","intent","items","phone","analyzer","cartId","action","createdAt")
  SELECT "id","sessionId","restaurantId","seq","buyer","nickname","text","intent","items","phone","analyzer","cartId","action","createdAt" FROM "LiveComment";

DROP TABLE "LiveComment";
DROP TABLE "LiveCart";
DROP TABLE "LiveSession";
ALTER TABLE "LiveSession_new" RENAME TO "LiveSession";
ALTER TABLE "LiveCart_new" RENAME TO "LiveCart";
ALTER TABLE "LiveComment_new" RENAME TO "LiveComment";

CREATE INDEX "LiveSession_restaurantId_status_idx" ON "LiveSession"("restaurantId", "status");
CREATE INDEX "LiveSession_merchantId_status_idx" ON "LiveSession"("merchantId", "status");
CREATE INDEX "LiveCart_code_status_idx" ON "LiveCart"("code", "status");
CREATE INDEX "LiveCart_restaurantId_createdAt_idx" ON "LiveCart"("restaurantId", "createdAt");
CREATE INDEX "LiveCart_merchantId_createdAt_idx" ON "LiveCart"("merchantId", "createdAt");
CREATE INDEX "LiveCart_sessionId_idx" ON "LiveCart"("sessionId");
CREATE INDEX "LiveComment_sessionId_createdAt_idx" ON "LiveComment"("sessionId", "createdAt");
CREATE INDEX "LiveComment_sessionId_buyer_idx" ON "LiveComment"("sessionId", "buyer");
