-- Appli d'équipe, étape 4 (31 décembre 2026) : conversation de l'équipe (src/teamChat.ts).
-- channel : « team » (fil général de toute l'équipe) ou « order:<code> » (fil d'une course, ouvert depuis le tableau).
-- author : « driver:<id> », « staff:<id> » ou « bot » (messages automatiques : statuts choisis ou corrigés).
-- Migration additive : une table nouvelle, aucune donnée touchée.

CREATE TABLE "TeamMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "channel" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "body" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "TeamMessage_channel_createdAt_idx" ON "TeamMessage"("channel", "createdAt");
CREATE INDEX "TeamMessage_createdAt_idx" ON "TeamMessage"("createdAt");
