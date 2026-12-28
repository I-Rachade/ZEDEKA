-- Demande de table sans réponse : relance par étapes (28 décembre 2026, écrans validés par Rachade). Migration
-- additive : colonnes nouvelles avec une valeur par défaut, aucune donnée touchée.
-- - Restaurant : délais de relance. callHelpMin : après ce délai sans « J'arrive », les collègues du serveur sonnent
--   (vide : pas de relance) ; callManagerMin : puis le gérant et la manageuse (vide : jamais) ; callHelpScope : ZONE
--   (collègues de la même zone d'abord) ou ALL (tous les serveurs).
-- - Appel de table : openSince (depuis quand il attend, un nouvel appui du client ne remet pas le compteur à zéro),
--   escalatedAt (gérant prévenu), helpZoneId (zone des collègues prévenus ; vide : tous), sentBy (gérant qui a envoyé
--   un serveur).
ALTER TABLE "Restaurant" ADD COLUMN "callHelpMin" INTEGER DEFAULT 2;
ALTER TABLE "Restaurant" ADD COLUMN "callManagerMin" INTEGER DEFAULT 4;
ALTER TABLE "Restaurant" ADD COLUMN "callHelpScope" TEXT NOT NULL DEFAULT 'ZONE';
ALTER TABLE "TableCall" ADD COLUMN "openSince" DATETIME;
ALTER TABLE "TableCall" ADD COLUMN "escalatedAt" DATETIME;
ALTER TABLE "TableCall" ADD COLUMN "helpZoneId" TEXT;
ALTER TABLE "TableCall" ADD COLUMN "sentBy" TEXT;
