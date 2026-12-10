-- Nouveautés : un restaurant publie lui-même ses vidéos (10 au plus) depuis son espace, si l'équipe l'a activé
-- dans l'admin (Restaurant.reelsEnabled, désactivé par défaut). Reel.restaurantId : restaurant auteur de la
-- vidéo (vide pour les vidéos de l'équipe). Migration additive : deux colonnes et un index, aucune donnée touchée.
ALTER TABLE "Restaurant" ADD COLUMN "reelsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Reel" ADD COLUMN "restaurantId" TEXT REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "Reel_restaurantId_idx" ON "Reel"("restaurantId");
