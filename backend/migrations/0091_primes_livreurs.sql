-- Primes des livreurs indépendants : pluie (bouton de la répartition), rush (heures réglées) et série de courses
-- sans désistement. Montants donnés par le directeur le 2026-12-01 : 200, 150 et 300 FCFA (additive).
ALTER TABLE "Settings" ADD COLUMN "rainBonus" INTEGER NOT NULL DEFAULT 200;
ALTER TABLE "Settings" ADD COLUMN "rushBonus" INTEGER NOT NULL DEFAULT 150;
ALTER TABLE "Settings" ADD COLUMN "streakBonus" INTEGER NOT NULL DEFAULT 300;
ALTER TABLE "Settings" ADD COLUMN "streakLength" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Settings" ADD COLUMN "raining" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Settings" ADD COLUMN "rainingSince" DATETIME;
ALTER TABLE "Settings" ADD COLUMN "rushHours" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Order" ADD COLUMN "driverBonus" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN "driverBonusKinds" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Driver" ADD COLUMN "deliveryStreak" INTEGER NOT NULL DEFAULT 0;
