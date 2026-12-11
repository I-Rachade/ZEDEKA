-- Réservations de table : notées par l'équipe du restaurant (gérant, manageuse, caissière), par exemple après un appel.
-- Statuts : BOOKED (réservée), SEATED (client arrivé), NO_SHOW (pas venu), CANCELLED. Migration additive.
CREATE TABLE "TableReservation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "customerPhone" TEXT NOT NULL DEFAULT '',
    "partySize" INTEGER NOT NULL,
    "at" DATETIME NOT NULL,
    "tableNumber" INTEGER,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'BOOKED',
    "createdBy" TEXT,
    "statusBy" TEXT,
    "statusAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TableReservation_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TableReservation_restaurantId_at_idx" ON "TableReservation"("restaurantId", "at");
