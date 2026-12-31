-- Livraison saisie par le livreur (31 décembre 2026, demande de Rachade) : une livraison reçue par un appel au livreur
-- est saisie dans l'appli Livreur comme une commande colis (source DRIVER). Le prix vient de la grille ; le livreur
-- peut le changer, et l'équipe le voit : prix de la grille gardé (gridFee) et commande signalée (driverPriced).
-- Migration additive : deux colonnes nouvelles sur OrderTrack, aucune donnée touchée.

ALTER TABLE "OrderTrack" ADD COLUMN "gridFee" INTEGER;
ALTER TABLE "OrderTrack" ADD COLUMN "driverPriced" BOOLEAN NOT NULL DEFAULT false;
