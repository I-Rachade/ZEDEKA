-- Montres connectées des serveurs (29 décembre 2026, demande de Rachade) : module à activer par restaurant dans le
-- backoffice, montres ajoutées par le gérant ou la manageuse, appairées par un code à 6 chiffres et attribuées à un
-- serveur. La montre affiche et fait vibrer les appels des tables du serveur (src/watches.ts).
-- Migration additive : une colonne et une table nouvelles, aucune donnée touchée. Pas synchronisée avec les serveurs
-- locaux : une montre s'appaire sur le cloud ou sur le serveur local du restaurant, chacun garde les siennes.

ALTER TABLE "Restaurant" ADD COLUMN "watchesEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "StaffWatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "waiterId" TEXT,
    "platform" TEXT,
    "pairingCode" TEXT,
    "pairingExpiresAt" DATETIME,
    "tokenHash" TEXT,
    "pairedAt" DATETIME,
    "lastSeenAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "StaffWatch_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StaffWatch_waiterId_fkey" FOREIGN KEY ("waiterId") REFERENCES "RestaurantStaff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "StaffWatch_restaurantId_idx" ON "StaffWatch"("restaurantId");
CREATE UNIQUE INDEX "StaffWatch_pairingCode_key" ON "StaffWatch"("pairingCode");
CREATE UNIQUE INDEX "StaffWatch_tokenHash_key" ON "StaffWatch"("tokenHash");
