-- Inscription en libre-service des livreurs indépendants (/livreur/inscription), séparée de celle des
-- conducteurs Zed (15 décembre 2026). Réglage des engins acceptés et des pièces à présenter pour chacun, et
-- pièces notées sur la fiche du candidat. Vide : règles par défaut (src/driverSignup.ts). Migration additive.
ALTER TABLE "Settings" ADD COLUMN "driverSignupRules" TEXT;
ALTER TABLE "Driver" ADD COLUMN "signupDocuments" TEXT;
