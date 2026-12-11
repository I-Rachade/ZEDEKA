-- Bibliothèque photos des plats : les photos de référence (Commons, Wikidata, cartes Zedeka, modèles TikTok) avec leur
-- nom de plat, leur description, leur source et leur licence. L'équipe la consulte et corrige les descriptions dans
-- l'admin ; l'opérateur d'un lien d'édition y choisit une photo pour un plat (toujours validé par « Appliquer »).
-- Elle est remplie et tenue à jour par la synchronisation du dossier base-photos-plats (PC de la direction).
-- Migration additive : une nouvelle table et ses index, aucune donnée touchée.
CREATE TABLE "PhotoLibraryItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "restaurant" TEXT,
    "origin" TEXT NOT NULL,
    "licence" TEXT,
    "credit" TEXT,
    "sourceUrl" TEXT,
    "hash" TEXT,
    "hasImage" BOOLEAN NOT NULL DEFAULT false,
    "hasThumb" BOOLEAN NOT NULL DEFAULT false,
    "onMenu" BOOLEAN NOT NULL DEFAULT false,
    "search" TEXT NOT NULL DEFAULT '',
    "editedAt" DATETIME,
    "editedBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PhotoLibraryItem_slug_key" ON "PhotoLibraryItem"("slug");
CREATE INDEX "PhotoLibraryItem_origin_idx" ON "PhotoLibraryItem"("origin");
CREATE INDEX "PhotoLibraryItem_onMenu_idx" ON "PhotoLibraryItem"("onMenu");
