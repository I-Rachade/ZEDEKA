-- Plats « sur place uniquement » (vin, etc.) : cochés dans la carte, ils ne se commandent qu'à table (QR code),
-- jamais en livraison ni à emporter. Migration additive : une colonne nouvelle, aucune donnée touchée.
ALTER TABLE "MenuItem" ADD COLUMN "onSiteOnly" BOOLEAN NOT NULL DEFAULT false;
