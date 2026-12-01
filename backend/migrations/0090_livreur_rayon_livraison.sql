-- Rayon de livraison choisi par le livreur (indépendant) ou réglé par l'équipe (salarié), en km autour de sa
-- position. Vide : pas de limite personnelle (additive).
ALTER TABLE "Driver" ADD COLUMN "deliveryRadiusKm" INTEGER;
