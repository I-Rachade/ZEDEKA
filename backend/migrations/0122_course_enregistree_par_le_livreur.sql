-- Course enregistrée par le livreur dans son appli, avec plusieurs arrêts possibles (demande de Rachade, 14 déc. 2026).
-- Liste des arrêts en JSON ; vide pour les autres courses. Migration additive.
ALTER TABLE "ZedRide" ADD COLUMN "stops" TEXT;
