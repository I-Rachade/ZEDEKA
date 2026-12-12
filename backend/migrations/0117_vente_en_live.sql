-- Module « Vente en live » (src/liveSale.ts) : interrupteur et tarif par commerce, lives et paniers avec code ZK.
-- Migration additive.
ALTER TABLE "Restaurant" ADD COLUMN "liveEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Restaurant" ADD COLUMN "liveFeeMode" TEXT NOT NULL DEFAULT 'COMMISSION';
ALTER TABLE "Restaurant" ADD COLUMN "liveCommissionRate" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Restaurant" ADD COLUMN "liveMonthlyFee" INTEGER;

CREATE TABLE "LiveSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "title" TEXT,
    "tiktokHandle" TEXT,
    "itemIds" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" DATETIME,
    CONSTRAINT "LiveSession_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "LiveSession_restaurantId_status_idx" ON "LiveSession"("restaurantId", "status");

CREATE TABLE "LiveCart" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LiveCart_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LiveSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "LiveCart_code_status_idx" ON "LiveCart"("code", "status");
CREATE INDEX "LiveCart_restaurantId_createdAt_idx" ON "LiveCart"("restaurantId", "createdAt");
CREATE INDEX "LiveCart_sessionId_idx" ON "LiveCart"("sessionId");
