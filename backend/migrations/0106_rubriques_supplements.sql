-- Suppléments rangés par rubrique dans la fiche du plat (ex. « Boissons », « Accompagnement », « Fromage »), comme
-- sur les grandes applis de livraison. Addon.group : nom de la rubrique ; vide, le supplément reste sous
-- « Suppléments ». Migration additive : une colonne, aucune donnée touchée.
ALTER TABLE "Addon" ADD COLUMN "group" TEXT;
