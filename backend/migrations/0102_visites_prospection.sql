-- Prospection du jour au backoffice (src/prospectVisits.ts) : chaque visite prévue (premières visites du commercial) et
-- chaque relance (WhatsApp ou appel) de la liste du jour, avec son résultat noté par l'équipe dans l'admin.
-- Migration additive : une table nouvelle, aucune donnée touchée.
CREATE TABLE "ProspectVisit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "day" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'VISIT',
    "agent" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "area" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "landline" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "hook" TEXT,
    "whatsappUrl" TEXT,
    "note" TEXT,
    "result" TEXT,
    "resultNote" TEXT,
    "resultAt" DATETIME,
    "resultBy" TEXT,
    "salesLeadId" TEXT REFERENCES "SalesLead" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "source" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ProspectVisit_day_kind_name_key" ON "ProspectVisit"("day", "kind", "name");
CREATE INDEX "ProspectVisit_result_day_idx" ON "ProspectVisit"("result", "day");
