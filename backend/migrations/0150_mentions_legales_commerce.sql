-- Mentions légales des commerces (30 décembre 2026, plan 2027 phase 1, module B étape 1) : raison sociale, NIF et RCCM
-- saisis par le gérant et imprimés sur ses tickets et bons. La facture certifiée de l'OTR viendra dans une étape suivante.
-- Migration additive : trois colonnes nouvelles, vides, aucune donnée touchée.

ALTER TABLE "Restaurant" ADD COLUMN "legalName" TEXT;
ALTER TABLE "Restaurant" ADD COLUMN "nif" TEXT;
ALTER TABLE "Restaurant" ADD COLUMN "rccm" TEXT;
