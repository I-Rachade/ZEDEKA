-- Envois groupés WhatsApp par Bird depuis le back-office (demande de Rachade, 14 déc. 2026). Migration additive.
CREATE TABLE "WhatsappBroadcast" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "templateSlug" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'fr',
    "category" TEXT,
    "preview" TEXT,
    "params" TEXT NOT NULL DEFAULT '{}',
    "audience" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" DATETIME,
    "createdBy" TEXT NOT NULL,
    "approvedBy" TEXT,
    "approvedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "WhatsappBroadcast_status_scheduledAt_idx" ON "WhatsappBroadcast"("status", "scheduledAt");

CREATE TABLE "WhatsappBroadcastRecipient" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "broadcastId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "sentAt" DATETIME,
    CONSTRAINT "WhatsappBroadcastRecipient_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "WhatsappBroadcast" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WhatsappBroadcastRecipient_broadcastId_phone_key" ON "WhatsappBroadcastRecipient"("broadcastId", "phone");
CREATE INDEX "WhatsappBroadcastRecipient_broadcastId_status_idx" ON "WhatsappBroadcastRecipient"("broadcastId", "status");
CREATE INDEX "WhatsappBroadcastRecipient_status_sentAt_idx" ON "WhatsappBroadcastRecipient"("status", "sentAt");

CREATE TABLE "WhatsappOptOut" (
    "phone" TEXT NOT NULL PRIMARY KEY,
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
