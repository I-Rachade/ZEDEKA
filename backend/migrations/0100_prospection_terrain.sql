-- Prospection sur le terrain (src/fieldLinks.ts, src/routes/fieldLinks.ts) : un lien par prospecteur, créé et terminé
-- dans l'admin, et les champs de la fiche remplie chez le commerce (domaine, position, repère, horaires, intérêt,
-- compte créé). Migration additive : une table nouvelle et des colonnes facultatives, aucune donnée touchée.
CREATE TABLE "FieldLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" DATETIME,
    "endedBy" TEXT
);
CREATE UNIQUE INDEX "FieldLink_token_key" ON "FieldLink"("token");

ALTER TABLE "SalesLead" ADD COLUMN "fieldLinkId" TEXT REFERENCES "FieldLink" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalesLead" ADD COLUMN "category" TEXT;
ALTER TABLE "SalesLead" ADD COLUMN "latitude" REAL;
ALTER TABLE "SalesLead" ADD COLUMN "longitude" REAL;
ALTER TABLE "SalesLead" ADD COLUMN "locationAccuracy" INTEGER;
ALTER TABLE "SalesLead" ADD COLUMN "landmark" TEXT;
ALTER TABLE "SalesLead" ADD COLUMN "openingHours" JSONB;
ALTER TABLE "SalesLead" ADD COLUMN "interest" TEXT;
ALTER TABLE "SalesLead" ADD COLUMN "restaurantId" TEXT;
ALTER TABLE "SalesLead" ADD COLUMN "merchantId" TEXT;
ALTER TABLE "SalesLead" ADD COLUMN "accountCreatedAt" DATETIME;
CREATE INDEX "SalesLead_fieldLinkId_createdAt_idx" ON "SalesLead"("fieldLinkId", "createdAt");
