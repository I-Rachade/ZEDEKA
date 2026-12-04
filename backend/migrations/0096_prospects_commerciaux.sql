-- Suivi des prospects et partenariats par commercial (contrat de la secrétaire, annexe 1 ; contrat du commercial,
-- art. 4 et 5 : 50 partenariats exclusifs par mois, 5 BtoB par semaine) (additive).
ALTER TABLE "Settings" ADD COLUMN "salesExclusiveMonthTarget" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "Settings" ADD COLUMN "salesBtobWeekTarget" INTEGER NOT NULL DEFAULT 5;

CREATE TABLE "SalesLead" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "phone" TEXT,
    "area" TEXT,
    "kind" TEXT NOT NULL,
    "source" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IDENTIFIED',
    "partnership" TEXT,
    "commercial" TEXT,
    "note" TEXT,
    "nextAction" TEXT,
    "lastActionAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signedAt" DATETIME,
    "activeAt" DATETIME,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SalesLead_status_lastActionAt_idx" ON "SalesLead"("status", "lastActionAt");
CREATE INDEX "SalesLead_commercial_activeAt_idx" ON "SalesLead"("commercial", "activeAt");
