-- Livreur indépendant : Zedeka prend un pourcentage des frais de livraison, ou le livreur paie un abonnement et
-- garde tous les frais (décision de Rachade, 6 déc. 2026). Additive.
ALTER TABLE "Driver" ADD COLUMN "feeMode" TEXT NOT NULL DEFAULT 'COMMISSION';
ALTER TABLE "Driver" ADD COLUMN "zedekaShare" INTEGER;
ALTER TABLE "Settings" ADD COLUMN "driverSubDayPrice" INTEGER NOT NULL DEFAULT 600;
ALTER TABLE "Settings" ADD COLUMN "driverSubMonthPrice" INTEGER NOT NULL DEFAULT 15000;

CREATE TABLE "DriverSubscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "driverId" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT,
    "startsAt" DATETIME NOT NULL,
    "endsAt" DATETIME NOT NULL,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DriverSubscription_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DriverSubscription_driverId_idx" ON "DriverSubscription"("driverId");
