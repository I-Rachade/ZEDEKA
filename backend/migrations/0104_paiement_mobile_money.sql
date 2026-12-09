-- Paiement mobile money sur le compte marchand de Zedeka (src/payments) : paiements des clients (MobilePayment) et
-- versements aux restaurants et aux livreurs indépendants (MobileTransfer).
-- Migration additive : deux tables nouvelles, aucune donnée touchée.
CREATE TABLE "MobilePayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT,
    "network" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failure" TEXT,
    "approvedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MobilePayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MobilePayment_orderId_createdAt_idx" ON "MobilePayment"("orderId", "createdAt");
CREATE INDEX "MobilePayment_status_createdAt_idx" ON "MobilePayment"("status", "createdAt");
CREATE INDEX "MobilePayment_provider_providerRef_idx" ON "MobilePayment"("provider", "providerRef");

CREATE TABLE "MobileTransfer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "settlementId" TEXT,
    "driverId" TEXT,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT,
    "network" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failure" TEXT,
    "createdBy" TEXT NOT NULL,
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MobileTransfer_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "RestaurantSettlement" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MobileTransfer_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "MobileTransfer_status_createdAt_idx" ON "MobileTransfer"("status", "createdAt");
CREATE INDEX "MobileTransfer_settlementId_idx" ON "MobileTransfer"("settlementId");
CREATE INDEX "MobileTransfer_driverId_createdAt_idx" ON "MobileTransfer"("driverId", "createdAt");
CREATE INDEX "MobileTransfer_provider_providerRef_idx" ON "MobileTransfer"("provider", "providerRef");
