-- Liens d'édition de la carte : un opérateur ou une secrétaire, sans accès au back-office, propose de nouvelles photos
-- et descriptions des plats d'un restaurant depuis un lien (/edition-plats/<jeton>). Les propositions attendent la
-- validation de l'équipe (bouton « Appliquer » sur la fiche du restaurant) avant de toucher la carte en ligne.
-- Migration additive : deux nouvelles tables et leurs index, aucune donnée touchée.
CREATE TABLE "MenuEditLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" DATETIME,
    "endedBy" TEXT,
    CONSTRAINT "MenuEditLink_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MenuEditLink_token_key" ON "MenuEditLink"("token");
CREATE INDEX "MenuEditLink_restaurantId_idx" ON "MenuEditLink"("restaurantId");

CREATE TABLE "MenuEditProposal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "linkId" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "imageUrls" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" DATETIME,
    "reviewedAt" DATETIME,
    "reviewedBy" TEXT,
    CONSTRAINT "MenuEditProposal_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "MenuEditLink" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MenuEditProposal_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MenuEditProposal_linkId_menuItemId_key" ON "MenuEditProposal"("linkId", "menuItemId");
CREATE INDEX "MenuEditProposal_restaurantId_status_idx" ON "MenuEditProposal"("restaurantId", "status");
