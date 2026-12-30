-- Alarme des commandes (30 décembre 2026, demande de Rachade, étude « plan 2027 » partie 3.2) : une commande sans
-- réponse fait sonner l'appli du restaurant comme un appel à 3 min, puis une 2e fois à 6 min (src/alerts.ts).
-- recalledAt note le 2e appel, une seule fois par commande. Migration additive : une colonne, aucune donnée touchée.

ALTER TABLE "OrderTrack" ADD COLUMN "recalledAt" DATETIME;
