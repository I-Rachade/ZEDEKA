-- Sonnerie des appels entrants, appli fermée (28 décembre 2026, src/fcm.ts) : l'application Android qui sait faire sonner
-- un appel (version 2.1 et plus) le dit en enregistrant son jeton Firebase.
-- Migration additive : une colonne nouvelle, aucune donnée touchée.
ALTER TABLE "PushSubscription" ADD COLUMN "ringer" BOOLEAN NOT NULL DEFAULT false;
