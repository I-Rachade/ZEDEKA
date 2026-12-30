-- Kit « Commandez chez nous » (30 décembre 2026, plan 2027 phase 1, module F) : d'où vient une commande passée
-- depuis l'affiche QR (QR) ou le lien partagé par le commerce (LIEN). Vide pour les autres commandes.
-- Migration additive : une colonne nouvelle, aucune donnée touchée.

ALTER TABLE "Order" ADD COLUMN "via" TEXT;
