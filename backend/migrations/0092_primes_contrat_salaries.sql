-- Primes du contrat de travail « Livreur à temps plein » (validé par le directeur le 2026-12-02) : 10e livraison du
-- jour (frais de la course, au moins 1 000 FCFA), 15e livraison du jour 1 000 FCFA, 20e 1 500 FCFA, 300e du mois
-- 10 000 FCFA. Primes pluie et série réservées aux indépendants par défaut (hors contrat des salariés) (additive).
ALTER TABLE "Settings" ADD COLUMN "staffTenthRank" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Settings" ADD COLUMN "staffTenthMin" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "Settings" ADD COLUMN "staffDayTier1Rank" INTEGER NOT NULL DEFAULT 15;
ALTER TABLE "Settings" ADD COLUMN "staffDayTier1Bonus" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "Settings" ADD COLUMN "staffDayTier2Rank" INTEGER NOT NULL DEFAULT 20;
ALTER TABLE "Settings" ADD COLUMN "staffDayTier2Bonus" INTEGER NOT NULL DEFAULT 1500;
ALTER TABLE "Settings" ADD COLUMN "staffMonthRank" INTEGER NOT NULL DEFAULT 300;
ALTER TABLE "Settings" ADD COLUMN "staffMonthBonus" INTEGER NOT NULL DEFAULT 10000;
ALTER TABLE "Settings" ADD COLUMN "staffRainStreak" BOOLEAN NOT NULL DEFAULT false;
