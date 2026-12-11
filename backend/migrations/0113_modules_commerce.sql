-- Modules en option d'un commerce, allumés par l'équipe Zedeka dans le backoffice : borne de commande, caisse
-- comptoir, réservations, tablette d'avis. Éteints par défaut. Migration additive : quatre colonnes.
ALTER TABLE "Restaurant" ADD COLUMN "kioskEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Restaurant" ADD COLUMN "counterEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Restaurant" ADD COLUMN "reservationsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Restaurant" ADD COLUMN "feedbackEnabled" BOOLEAN NOT NULL DEFAULT false;
