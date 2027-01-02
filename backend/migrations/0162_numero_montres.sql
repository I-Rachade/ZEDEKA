-- Montres numérotées par Zedeka (2 janvier 2027, demande de Rachade) : l'admin Zedeka ajoute les montres, leur donne
-- un numéro (unique dans tout Zedeka) et les attribue à un restaurant ; le restaurant attribue ensuite chaque montre à
-- un serveur. La montre affiche son numéro au lieu du prénom du serveur.
-- Propriétaire de la montre (owner) : RESTAURANT (achetée par le restaurant) ou ZEDEKA (propriété de Zedeka), choisi
-- par l'admin ; vide pour les montres déjà en service (à préciser).
-- Migration additive : deux colonnes et un index nouveaux. Les montres déjà enregistrées reçoivent un numéro dans la
-- nouvelle colonne (1, 2, 3… par ordre d'ajout) ; aucune autre donnée n'est touchée.

ALTER TABLE "StaffWatch" ADD COLUMN "number" INTEGER;
ALTER TABLE "StaffWatch" ADD COLUMN "owner" TEXT;

UPDATE "StaffWatch" SET "number" = (
    SELECT COUNT(*) FROM "StaffWatch" AS w2
    WHERE w2."createdAt" < "StaffWatch"."createdAt" OR (w2."createdAt" = "StaffWatch"."createdAt" AND w2."id" <= "StaffWatch"."id")
) WHERE "number" IS NULL;

CREATE UNIQUE INDEX "StaffWatch_number_key" ON "StaffWatch"("number");
