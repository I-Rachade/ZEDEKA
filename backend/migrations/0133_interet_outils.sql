-- « Me prévenir » / « Ça m'intéresse » (écrans validés le 25 décembre 2026) : un commerce signale qu'un outil pas
-- encore ouvert l'intéresse (vente en live, entrepôt, solde Zedeka…). L'équipe voit la liste dans l'admin, page
-- Services. Une seule ligne par commerce et par outil. Migration additive : une table nouvelle, aucune donnée touchée.
CREATE TABLE "ToolInterest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "partnerType" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "partnerName" TEXT NOT NULL,
    "phone" TEXT,
    "tool" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ToolInterest_partnerType_partnerId_tool_key" ON "ToolInterest"("partnerType", "partnerId", "tool");
CREATE INDEX "ToolInterest_tool_idx" ON "ToolInterest"("tool");
