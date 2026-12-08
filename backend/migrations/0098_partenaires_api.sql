-- Partenaires par API (Asigame Live, décision de Rachade le 8 déc. 2026) : commandes reçues d'un partenaire
-- (API 1) et courses Zedeka proposées à ses livreurs (API 2). Additive : deux nouvelles tables, rien ne change dans
-- "Order" (D1 limite une table à 100 colonnes).
CREATE TABLE "ApiPartner" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "webhookSecret" TEXT NOT NULL,
    "webhookUrl" TEXT,
    "offerUrl" TEXT,
    "priorityWindowSec" INTEGER NOT NULL DEFAULT 60,
    "offerAfterSec" INTEGER NOT NULL DEFAULT 120,
    "sharePercent" INTEGER NOT NULL DEFAULT 50,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ApiPartner_keyHash_key" ON "ApiPartner"("keyHash");

CREATE TABLE "PartnerOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "ref" TEXT,
    "releasedAt" DATETIME,
    "syncedStatus" TEXT,
    "takenAt" DATETIME,
    "courierName" TEXT,
    "courierPhone" TEXT,
    "latitude" REAL,
    "longitude" REAL,
    "locationAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PartnerOrder_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PartnerOrder_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "ApiPartner" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PartnerOrder_orderId_key" ON "PartnerOrder"("orderId");
CREATE UNIQUE INDEX "PartnerOrder_partnerId_ref_key" ON "PartnerOrder"("partnerId", "ref");
CREATE INDEX "PartnerOrder_partnerId_direction_createdAt_idx" ON "PartnerOrder"("partnerId", "direction", "createdAt");
