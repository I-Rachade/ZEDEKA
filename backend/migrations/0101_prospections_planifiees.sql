-- Prospections planifiées (src/fieldMissions.ts) : l'équipe envoie un prospecteur à un lieu placé sur la carte, un jour
-- donné ; ses fiches y sont rattachées et il termine la mission sur place (position et distance gardées).
-- Migration additive : une table nouvelle et une colonne facultative, aucune donnée touchée.
CREATE TABLE "FieldMission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fieldLinkId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "area" TEXT,
    "latitude" REAL NOT NULL,
    "longitude" REAL NOT NULL,
    "plannedFor" DATETIME NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "doneAt" DATETIME,
    "doneBy" TEXT,
    "doneLatitude" REAL,
    "doneLongitude" REAL,
    "doneDistance" INTEGER,
    "doneNote" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FieldMission_fieldLinkId_fkey" FOREIGN KEY ("fieldLinkId") REFERENCES "FieldLink" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "FieldMission_fieldLinkId_plannedFor_idx" ON "FieldMission"("fieldLinkId", "plannedFor");
CREATE INDEX "FieldMission_status_plannedFor_idx" ON "FieldMission"("status", "plannedFor");

ALTER TABLE "SalesLead" ADD COLUMN "fieldMissionId" TEXT REFERENCES "FieldMission" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
