-- Zones de tables d'un restaurant (17 décembre 2026) : les tables se regroupent (ex. tables 1 à 5 « Entrée », 6 à 10
-- « Rooftop »). Dans une zone, un plat peut être retiré de la carte ou coûter plus (ou moins) cher. Une table sans
-- zone garde la carte et les prix normaux. Migration additive : deux tables nouvelles et une colonne facultative,
-- aucune donnée touchée.
CREATE TABLE "TableZone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TableZone_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TableZone_restaurantId_idx" ON "TableZone"("restaurantId");

-- Règle d'un plat dans une zone : retiré de la carte (hidden), ou écart de prix en FCFA (extra, ajouté au prix du plat
-- et de chacune de ses variantes ; négatif pour une baisse).
CREATE TABLE "TableZoneItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "zoneId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "extra" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "TableZoneItem_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "TableZone" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TableZoneItem_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TableZoneItem_zoneId_menuItemId_key" ON "TableZoneItem"("zoneId", "menuItemId");

-- Zone de la table (vide : sans zone). Une zone supprimée laisse ses tables sans zone.
ALTER TABLE "RestaurantTable" ADD COLUMN "zoneId" TEXT REFERENCES "TableZone" ("id") ON DELETE SET NULL;
