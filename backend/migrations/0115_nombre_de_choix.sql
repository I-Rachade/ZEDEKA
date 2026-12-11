-- Nombre de choix par rubrique de suppléments d'un plat (ex. Accompagnements : au moins 2, au plus 6), réglé par le
-- restaurant ou l'équipe. Migration additive : une colonne JSON, vide par défaut (aucune limite).
ALTER TABLE "MenuItem" ADD COLUMN "choiceLimits" JSONB NOT NULL DEFAULT '[]';
-- Plat à composer (ex. khom) : le client choisit le nombre de pièces (boules), prix par pièce, avec un minimum.
ALTER TABLE "MenuItem" ADD COLUMN "unitName" TEXT;
ALTER TABLE "MenuItem" ADD COLUMN "minUnits" INTEGER NOT NULL DEFAULT 1;
