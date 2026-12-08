-- Prospection sur le terrain (src/fieldLinks.ts, src/routes/fieldLinks.ts) : un lien par prospecteur, créé et terminé
-- dans l'admin, et les champs de la fiche remplie chez le commerce (domaine, position, repère, horaires, intérêt,
-- compte créé), le check-in du prospecteur et sa position GPS à chaque fiche. Migration additive : deux tables nouvelles et des colonnes facultatives, aucune donnée touchée.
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

-- Check-in du prospecteur (nom et prénom, position à l'arrivée).
CREATE TABLE "FieldCheckin" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fieldLinkId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "latitude" REAL,
    "longitude" REAL,
    "accuracy" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FieldCheckin_fieldLinkId_fkey" FOREIGN KEY ("fieldLinkId") REFERENCES "FieldLink" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "FieldCheckin_fieldLinkId_createdAt_idx" ON "FieldCheckin"("fieldLinkId", "createdAt");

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
-- Prospecteur et sa position GPS à l'envoi de la fiche (carte de la prospection).
ALTER TABLE "SalesLead" ADD COLUMN "fieldCheckinId" TEXT REFERENCES "FieldCheckin" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalesLead" ADD COLUMN "agentLatitude" REAL;
ALTER TABLE "SalesLead" ADD COLUMN "agentLongitude" REAL;
ALTER TABLE "SalesLead" ADD COLUMN "agentAccuracy" INTEGER;
CREATE INDEX "SalesLead_fieldLinkId_createdAt_idx" ON "SalesLead"("fieldLinkId", "createdAt");
