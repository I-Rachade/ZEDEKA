-- Borne : réglage par restaurant « la commande part en cuisine seulement après paiement au comptoir ».
-- S'applique aux commandes de la borne (kioskNumber) ; la table Order est déjà à la limite de 100 colonnes de D1.
ALTER TABLE "Restaurant" ADD COLUMN "kioskPayFirst" BOOLEAN NOT NULL DEFAULT false;
