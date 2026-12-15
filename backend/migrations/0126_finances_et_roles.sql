-- Audit du 15 décembre 2026, côté admin, finances, partenaires et rôles. Migration additive : aucune donnée changée.

-- Versement d'un relevé : verrou pris de façon atomique, un seul versement à la fois.
ALTER TABLE "RestaurantSettlement" ADD COLUMN "transferLockedAt" DATETIME;

-- Versement à un livreur : clé envoyée par l'écran, le même versement n'est pas fait deux fois.
ALTER TABLE "MobileTransfer" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "MobileTransfer_idempotencyKey_key" ON "MobileTransfer"("idempotencyKey");

-- API 2 : codes de remise faux envoyés par un partenaire (bloqué à 5).
ALTER TABLE "PartnerOrder" ADD COLUMN "codeFails" INTEGER NOT NULL DEFAULT 0;

-- Paie : approbation du directeur avant paiement.
ALTER TABLE "Payslip" ADD COLUMN "approvedBy" TEXT;
ALTER TABLE "Payslip" ADD COLUMN "approvedAt" DATETIME;
ALTER TABLE "Settings" ADD COLUMN "payrollApprovalThreshold" INTEGER NOT NULL DEFAULT 0;

-- Bibliothèque photos : clé de synchronisation tirée au hasard (empreinte seulement).
ALTER TABLE "Settings" ADD COLUMN "photoSyncKeyHash" TEXT;

-- Envois groupés : origine du refus (INBOUND : STOP écrit par la personne). Lignes d'avant : UNKNOWN.
ALTER TABLE "WhatsappOptOut" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'UNKNOWN';

-- Remboursements dus aux clients (mobile money), à part de "Order" (limite de 100 colonnes de D1).
CREATE TABLE "OrderRefund" (
    "orderId" TEXT NOT NULL PRIMARY KEY,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "dueAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "refundedAt" DATETIME,
    "refundRef" TEXT,
    "refundedBy" TEXT,
    CONSTRAINT "OrderRefund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "OrderRefund_refundedAt_dueAt_idx" ON "OrderRefund"("refundedAt", "dueAt");
