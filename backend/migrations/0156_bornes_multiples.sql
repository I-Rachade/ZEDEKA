-- Plusieurs bornes de commande par restaurant (30 décembre 2026, demande de Rachade) : toutes les tablettes utilisent
-- le même lien de borne, chacune reçoit un nom au premier lancement (Borne 1, Borne 2 · Entrée…). Chaque commande
-- garde la borne qui l'a passée (imprimée sur le bon, visible dans les commandes). Les numéros d'appel restent communs
-- à toutes les bornes du restaurant ; un compteur du jour les donne sans doublon même si deux bornes valident ensemble.
-- Migration additive : deux colonnes et deux tables nouvelles, aucune donnée touchée.

ALTER TABLE "Order" ADD COLUMN "kioskDeviceId" TEXT;
ALTER TABLE "Order" ADD COLUMN "kioskDeviceName" TEXT;

CREATE TABLE "KioskDevice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "lastSeenAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KioskDevice_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "KioskDevice_restaurantId_idx" ON "KioskDevice"("restaurantId");

CREATE TABLE "KioskCounter" (
    "restaurantId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "last" INTEGER NOT NULL,
    PRIMARY KEY ("restaurantId", "day")
);
