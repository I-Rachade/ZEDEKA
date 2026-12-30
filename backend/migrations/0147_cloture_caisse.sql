-- Clôture de caisse du soir (30 décembre 2026, plan 2027 phase 1, module K) : fond de caisse, espèces encaissées au
-- comptoir et espèces comptées, une clôture par restaurant et par jour (src/cashClosing.ts).
-- Migration additive : une table nouvelle, aucune donnée touchée.

CREATE TABLE "CashClosing" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "openingFloat" INTEGER NOT NULL,
    "cashSales" INTEGER NOT NULL,
    "countedCash" INTEGER NOT NULL,
    "gap" INTEGER NOT NULL,
    "note" TEXT,
    "closedBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CashClosing_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CashClosing_restaurantId_day_key" ON "CashClosing"("restaurantId", "day");
