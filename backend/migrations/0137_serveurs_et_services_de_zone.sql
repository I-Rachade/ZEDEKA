-- Serveurs et services par zone (28 décembre 2026). Migration additive : colonnes facultatives et une table nouvelle,
-- aucune donnée touchée.
-- - Rôle WAITER (serveur, serveuse) dans RestaurantStaff.role : colonne texte, rien à changer.
-- - Serveur attribué à une zone, ou à une table (la table passe avant la zone). Serveur supprimé : plus de serveur.
-- - Zone : ce qui est mis en avant (MENU : la carte ; SERVICE : le serveur et les services) et taille du bouton
--   « Appeler » (SMALL, MEDIUM, LARGE).
-- - Ouverture propre à chaque zone (hors service, ouverte quand le restaurant est fermé, horaires).
-- - Services d'une zone (ex. Glaçons, Transat), ajoutés par le gérant, la manageuse ou l'équipe Zedeka.
-- - Appel de table : service demandé et serveur prévenu.
ALTER TABLE "TableZone" ADD COLUMN "waiterId" TEXT REFERENCES "RestaurantStaff" ("id") ON DELETE SET NULL;
ALTER TABLE "TableZone" ADD COLUMN "focus" TEXT NOT NULL DEFAULT 'MENU';
ALTER TABLE "TableZone" ADD COLUMN "bellSize" TEXT NOT NULL DEFAULT 'SMALL';
-- Ouverture de la zone : FOLLOW (suit le restaurant), CLOSED (hors service) ou OPEN (ouverte même si le restaurant
-- est fermé), jusqu'à openUntil s'il est donné (puis retour à FOLLOW). openingHours : horaires propres à la zone (vide :
-- ceux du restaurant).
ALTER TABLE "TableZone" ADD COLUMN "openMode" TEXT NOT NULL DEFAULT 'FOLLOW';
ALTER TABLE "TableZone" ADD COLUMN "openUntil" DATETIME;
ALTER TABLE "TableZone" ADD COLUMN "openingHours" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "RestaurantTable" ADD COLUMN "waiterId" TEXT REFERENCES "RestaurantStaff" ("id") ON DELETE SET NULL;

CREATE TABLE "ZoneService" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "zoneId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hint" TEXT,
    "icon" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ZoneService_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "TableZone" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ZoneService_zoneId_idx" ON "ZoneService"("zoneId");

ALTER TABLE "TableCall" ADD COLUMN "serviceName" TEXT;
ALTER TABLE "TableCall" ADD COLUMN "waiterId" TEXT;
