-- Vente en live, étape 2 (src/liveSale.ts, src/liveIntent.ts) : lecture automatique des commentaires du live TikTok,
-- paniers créés tout seuls. Migration additive.
ALTER TABLE "LiveSession" ADD COLUMN "autoRead" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LiveSession" ADD COLUMN "phoneConsent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LiveSession" ADD COLUMN "readerStatus" TEXT;
ALTER TABLE "LiveSession" ADD COLUMN "readerError" TEXT;
ALTER TABLE "LiveSession" ADD COLUMN "readerStartedAt" DATETIME;
ALTER TABLE "LiveSession" ADD COLUMN "lastSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "LiveCart" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'MANUAL';

CREATE TABLE "LiveComment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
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
CREATE INDEX "LiveComment_sessionId_createdAt_idx" ON "LiveComment"("sessionId", "createdAt");
CREATE INDEX "LiveComment_sessionId_buyer_idx" ON "LiveComment"("sessionId", "buyer");
