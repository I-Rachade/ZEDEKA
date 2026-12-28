-- Partenaire « sur place seulement » (28 décembre 2026) : un restaurant peut utiliser toutes les fonctions sur place
-- (QR de table, borne, caisse, espace commerce) sans être proposé aux clients qui commandent en ligne.
-- Migration additive : une colonne nouvelle, vraie par défaut, aucun restaurant existant ne change.
ALTER TABLE "Restaurant" ADD COLUMN "onlineOrders" BOOLEAN NOT NULL DEFAULT true;
