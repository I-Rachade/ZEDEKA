-- Sac de livraison des livreurs indépendants (contrat « Livreur partenaire indépendant », art. 5) : forfait de départ
-- 2 000 FCFA (2 premiers mois), puis 1 000 FCFA à la fin de chaque mois ; valeur en cas de perte à fixer (additive).
ALTER TABLE "Settings" ADD COLUMN "bagStartFee" INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE "Settings" ADD COLUMN "bagMonthlyFee" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "Settings" ADD COLUMN "bagValue" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "DriverBag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "driverId" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "issuedAt" DATETIME NOT NULL,
    "startFee" INTEGER NOT NULL,
    "monthlyFee" INTEGER NOT NULL,
    "conditionOut" TEXT,
    "returnedAt" DATETIME,
    "conditionIn" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DriverBag_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DriverBag_driverId_idx" ON "DriverBag"("driverId");

CREATE TABLE "DriverBagPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bagId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DriverBagPayment_bagId_fkey" FOREIGN KEY ("bagId") REFERENCES "DriverBag" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DriverBagPayment_bagId_idx" ON "DriverBagPayment"("bagId");
