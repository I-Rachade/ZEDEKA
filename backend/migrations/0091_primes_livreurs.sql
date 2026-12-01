-- Primes des livreurs (indépendants et salariés) : pluie (bouton de la répartition) et série de courses sans
-- désistement. Montants donnés par le directeur le 2026-12-01 : 200 et 300 FCFA ; pas de prime rush (additive).
ALTER TABLE "Settings" ADD COLUMN "rainBonus" INTEGER NOT NULL DEFAULT 200;
ALTER TABLE "Settings" ADD COLUMN "streakBonus" INTEGER NOT NULL DEFAULT 300;
ALTER TABLE "Settings" ADD COLUMN "streakLength" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Settings" ADD COLUMN "raining" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Settings" ADD COLUMN "rainingSince" DATETIME;
ALTER TABLE "Order" ADD COLUMN "driverBonus" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN "driverBonusKinds" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Driver" ADD COLUMN "deliveryStreak" INTEGER NOT NULL DEFAULT 0;
