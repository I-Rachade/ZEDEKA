-- Distance maximale de livraison d'un repas, en km par la route (audit du 15 décembre 2026). Au-delà, la commande
-- livrée est refusée et la liste des restaurants affiche « Trop loin pour la livraison ». 0 : aucune limite.
-- Migration additive.
ALTER TABLE "Settings" ADD COLUMN "foodMaxKm" INTEGER NOT NULL DEFAULT 15;
