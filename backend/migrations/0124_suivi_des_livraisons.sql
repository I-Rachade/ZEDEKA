-- Audit du 15 décembre 2026, côté livreur et livraison. Migration additive.
-- Suivi d'une livraison à part de "Order" (D1 limite une table à 100 colonnes) : codes de remise faux, heure de
-- réception de la remise par le serveur, stock rendu après annulation, alertes de commande bloquée.
CREATE TABLE "OrderTrack" (
    "orderId" TEXT NOT NULL PRIMARY KEY,
    "deliveryCodeFails" INTEGER NOT NULL DEFAULT 0,
    "handedOverReceivedAt" DATETIME,
    "stockRestoredAt" DATETIME,
    "alertedPrepAt" DATETIME,
    "alertedNoDriverAt" DATETIME,
    "alertedHandoverAt" DATETIME,
    CONSTRAINT "OrderTrack_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Délais des alertes de commande bloquée (minutes), modifiables dans les Réglages.
ALTER TABLE "Settings" ADD COLUMN "stuckPrepGraceMinutes" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Settings" ADD COLUMN "stuckReadyMinutes" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Settings" ADD COLUMN "stuckHandoverMinutes" INTEGER NOT NULL DEFAULT 60;
ALTER TABLE "Settings" ADD COLUMN "pendingAutoCancelMinutes" INTEGER NOT NULL DEFAULT 20;

-- Course Zed : recherche relancée après le désistement du conducteur.
ALTER TABLE "ZedRide" ADD COLUMN "searchRestartedAt" DATETIME;
