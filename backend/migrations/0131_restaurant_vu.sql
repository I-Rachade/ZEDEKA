-- Dernier pouls de l'écran d'un commerce (24 décembre 2026) : « joignable » veut dire un écran vu depuis moins de
-- 10 min ou des notifications actives, pas seulement des identifiants (src/restaurantReach.ts). Écrit par
-- /api/restaurant/pulse au plus une fois par minute. Migration additive : une colonne facultative, aucune donnée touchée.
ALTER TABLE "Restaurant" ADD COLUMN "lastSeenAt" DATETIME;
