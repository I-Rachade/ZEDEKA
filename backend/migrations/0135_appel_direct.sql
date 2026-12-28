-- Appel direct dans l'appli (28 décembre 2026, src/directCall.ts) : équipe ↔ livreurs, restaurants, boutiques et
-- marchands, livreurs salariés entre eux, par Internet et sans montrer les numéros.
-- Migration additive : une table nouvelle, aucune donnée touchée.
CREATE TABLE "DirectCall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "line" TEXT NOT NULL,
    "callerParty" TEXT NOT NULL,
    "callerUser" TEXT NOT NULL,
    "calleeParty" TEXT NOT NULL,
    "answeredBy" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RINGING',
    "endReason" TEXT,
    "offer" TEXT NOT NULL,
    "answer" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" DATETIME,
    "endedAt" DATETIME
);
CREATE INDEX "DirectCall_line_createdAt_idx" ON "DirectCall"("line", "createdAt");
CREATE INDEX "DirectCall_calleeParty_status_createdAt_idx" ON "DirectCall"("calleeParty", "status", "createdAt");
CREATE INDEX "DirectCall_createdAt_idx" ON "DirectCall"("createdAt");
