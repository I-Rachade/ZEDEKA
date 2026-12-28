-- Appel dans l'appli entre le client et le livreur (25 décembre 2026, src/voiceCall.ts) : appel par Internet, sans
-- montrer les numéros, pour une commande (repas, colis, vente d'une boutique) ou une course Zed.
-- Migration additive : une table nouvelle, aucune donnée touchée.
CREATE TABLE "VoiceCall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT,
    "rideId" TEXT,
    "driverId" TEXT,
    "caller" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RINGING',
    "endReason" TEXT,
    "offer" TEXT NOT NULL,
    "answer" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" DATETIME,
    "endedAt" DATETIME,
    CONSTRAINT "VoiceCall_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "VoiceCall_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "ZedRide" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "VoiceCall_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "VoiceCall_orderId_createdAt_idx" ON "VoiceCall"("orderId", "createdAt");
CREATE INDEX "VoiceCall_rideId_createdAt_idx" ON "VoiceCall"("rideId", "createdAt");
CREATE INDEX "VoiceCall_driverId_status_idx" ON "VoiceCall"("driverId", "status");
