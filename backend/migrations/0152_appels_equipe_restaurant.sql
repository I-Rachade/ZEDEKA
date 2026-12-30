-- Appels et talkie-walkie entre équipiers d'un restaurant (30 décembre 2026, demande de Rachade) : le gérant, la
-- manageuse, les caissières et les serveurs s'appellent dans l'appli (src/directCall.ts), et s'envoient des messages
-- vocaux courts ou des messages rapides, aussi depuis les montres des serveurs (src/teamVoice.ts).
-- Migration additive : deux colonnes et une table nouvelles, aucune donnée touchée. La table n'est pas synchronisée
-- avec les serveurs locaux : les messages vivent là où ils sont envoyés (cloud ou serveur local) et sont effacés après 12 h.

ALTER TABLE "PushSubscription" ADD COLUMN "member" TEXT;
ALTER TABLE "Restaurant" ADD COLUMN "teamQuickMessages" TEXT;

CREATE TABLE "TeamVoiceNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "fromKey" TEXT NOT NULL,
    "fromName" TEXT NOT NULL,
    "toKey" TEXT NOT NULL,
    "text" TEXT,
    "audio" TEXT,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamVoiceNote_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TeamVoiceNote_restaurantId_createdAt_idx" ON "TeamVoiceNote"("restaurantId", "createdAt");
