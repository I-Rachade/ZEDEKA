-- Borne de commande (kiosque) : une tablette posée dans le restaurant où le client commande seul et paie au comptoir.
-- Le restaurant a un lien de borne secret (kioskToken) ; chaque commande passée à la borne reçoit un numéro d'appel
-- du jour (kioskNumber), affiché au client et au comptoir.
-- Migration additive : deux colonnes et un index, aucune donnée touchée.
ALTER TABLE "Restaurant" ADD COLUMN "kioskToken" TEXT;
CREATE UNIQUE INDEX "Restaurant_kioskToken_key" ON "Restaurant"("kioskToken");
ALTER TABLE "Order" ADD COLUMN "kioskNumber" INTEGER;
