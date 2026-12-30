-- Montres des serveurs, suite (30 décembre 2026, choix de Rachade) :
-- - « J'arrive dans 2 min » depuis la montre : le client voit le délai (TableCall.ackEtaMin) ;
-- - batterie de chaque montre sur la page Montres du gérant (StaffWatch.battery, batteryAt).
-- Migration additive : trois colonnes, aucune donnée touchée.

ALTER TABLE "TableCall" ADD COLUMN "ackEtaMin" INTEGER;
ALTER TABLE "StaffWatch" ADD COLUMN "battery" INTEGER;
ALTER TABLE "StaffWatch" ADD COLUMN "batteryAt" DATETIME;
