-- Appli d'équipe, étape 4 bis (31 décembre 2026) : messages privés, photos, messages vocaux et position partagée.
-- Les fichiers (photo, son) sont dans le stockage R2 (clé fileKey) ; la position, en latitude et longitude.
-- Messages privés : channel « dm:<sujet>~<sujet> » (src/teamChat.ts), sans colonne nouvelle.
-- Migration additive : colonnes nouvelles, vides pour les messages existants.

ALTER TABLE "TeamMessage" ADD COLUMN "fileKey" TEXT;
ALTER TABLE "TeamMessage" ADD COLUMN "fileType" TEXT;
ALTER TABLE "TeamMessage" ADD COLUMN "durationMs" INTEGER;
ALTER TABLE "TeamMessage" ADD COLUMN "latitude" REAL;
ALTER TABLE "TeamMessage" ADD COLUMN "longitude" REAL;
