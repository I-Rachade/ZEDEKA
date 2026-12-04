-- Supplément de nuit et de week-end sur la grille de prix (contrat de livraison exclusif : tarifs jour, nuit,
-- week-end). 0 par défaut : aucun changement de prix tant que le directeur ne fixe pas de montant (additive).
ALTER TABLE "Settings" ADD COLUMN "nightSurcharge" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Settings" ADD COLUMN "weekendSurcharge" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Settings" ADD COLUMN "dayStartHour" INTEGER NOT NULL DEFAULT 8;
ALTER TABLE "Settings" ADD COLUMN "nightStartHour" INTEGER NOT NULL DEFAULT 20;
