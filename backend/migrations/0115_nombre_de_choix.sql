-- Nombre de choix par rubrique de suppléments d'un plat (ex. Accompagnements : au moins 2, au plus 6), réglé par le
-- restaurant ou l'équipe. Migration additive : une colonne JSON, vide par défaut (aucune limite).
ALTER TABLE "MenuItem" ADD COLUMN "choiceLimits" JSONB NOT NULL DEFAULT '[]';
