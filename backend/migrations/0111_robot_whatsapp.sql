-- Robot WhatsApp (Bird) : conversations par numéro de client et notifications déjà traitées. Migration additive.
CREATE TABLE "WhatsappBotSession" (
    "phone" TEXT NOT NULL PRIMARY KEY,
    "step" TEXT NOT NULL DEFAULT 'START',
    "kind" TEXT,
    "keyword" TEXT,
    "pickupLat" REAL,
    "pickupLng" REAL,
    "dropLat" REAL,
    "dropLng" REAL,
    "details" TEXT,
    "misses" INTEGER NOT NULL DEFAULT 0,
    "pausedUntil" DATETIME,
    "absenceSentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "WhatsappBotEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "WhatsappBotEvent_createdAt_idx" ON "WhatsappBotEvent"("createdAt");
