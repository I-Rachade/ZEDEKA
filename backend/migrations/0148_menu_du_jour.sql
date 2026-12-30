-- Menu du jour et horaires des plats (30 décembre 2026, plan 2027 phase 1, module L) : jours et heures où un plat
-- est servi, et « Plat du jour » mis en tête de la carte (src/menuHours.ts).
-- Migration additive : quatre colonnes nouvelles avec une valeur par défaut, aucune donnée touchée.

ALTER TABLE "MenuItem" ADD COLUMN "serveDays" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MenuItem" ADD COLUMN "serveFrom" TEXT;
ALTER TABLE "MenuItem" ADD COLUMN "serveUntil" TEXT;
ALTER TABLE "MenuItem" ADD COLUMN "dishOfDay" BOOLEAN NOT NULL DEFAULT false;
