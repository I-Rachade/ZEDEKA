-- Suppléments rangés par rubrique dans la fiche du plat (ex. « Boissons », « Accompagnement », « Fromage »), comme
-- sur les grandes applis de livraison. Addon.group : nom de la rubrique ; vide, le supplément reste sous
-- « Suppléments ». Addon.allItems : proposé sur tous les plats du restaurant (ex. les boissons). MenuItem.requiredGroups :
-- rubriques où le client doit choisir un supplément pour ce plat (ex. l'accompagnement).
-- Migration additive : trois colonnes, aucune donnée touchée.
ALTER TABLE "Addon" ADD COLUMN "group" TEXT;
ALTER TABLE "Addon" ADD COLUMN "allItems" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "MenuItem" ADD COLUMN "requiredGroups" JSONB NOT NULL DEFAULT '[]';
