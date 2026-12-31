-- Appli d'équipe, étape 1 (31 décembre 2026, plan validé par Rachade) : statut des membres de l'équipe.
-- Le statut automatique (disponible, vers le ramassage, en livraison, problème, hors ligne) est calculé à la lecture,
-- depuis les courses et la position (src/teamPresence.ts). Ici, seulement le statut choisi à la main (pause, recharge,
-- panne, en réunion…) avec son heure de fin, et l'historique des changements (qui, quoi, quand, par qui).
-- subject : « driver:<id> » pour un livreur, « staff:<id> » pour un membre du bureau (« staff:admin » : directeur
-- connecté par le mot de passe ADMIN_PASSWORD).
-- Migration additive : deux tables nouvelles, aucune donnée touchée.

CREATE TABLE "TeamPresence" (
    "subject" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "until" DATETIME,
    "setBy" TEXT,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "TeamPresenceEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "note" TEXT,
    "until" DATETIME,
    "byName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "TeamPresenceEvent_subject_createdAt_idx" ON "TeamPresenceEvent"("subject", "createdAt");
CREATE INDEX "TeamPresenceEvent_createdAt_idx" ON "TeamPresenceEvent"("createdAt");
