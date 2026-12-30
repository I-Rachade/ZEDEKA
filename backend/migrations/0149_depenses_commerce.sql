-- Dépenses du commerce et reste de la journée (30 décembre 2026, plan 2027 phase 1, module R) : le gérant note gaz,
-- marché, loyer… et voit ventes moins dépenses (src/shopExpenses.ts).
-- Migration additive : une table nouvelle, aucune donnée touchée.

CREATE TABLE "ShopExpense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "label" TEXT,
    "amount" INTEGER NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShopExpense_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ShopExpense_restaurantId_day_idx" ON "ShopExpense"("restaurantId", "day");
