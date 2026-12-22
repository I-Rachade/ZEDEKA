-- Portefeuille Zedeka (22 décembre 2026, voir PORTEFEUILLE.md) : un solde par client, restaurant, marchand et livreur
-- indépendant. Migration additive : quatre tables nouvelles et des réglages, aucune donnée touchée.
--
-- D1 n'a pas de transactions : un solde ne bouge QUE par une ligne du journal (WalletEntry). Les déclencheurs
-- appliquent la ligne au solde dans la même instruction (atomique), refusent un disponible négatif, un solde gelé ou
-- un mouvement qui ne va pas avec le titulaire, et interdisent de modifier ou d'effacer le journal.
-- balance : total ; held : partie bloquée jusqu'à la livraison ; disponible = balance - held.

CREATE TABLE "Wallet" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerType" TEXT NOT NULL CHECK ("ownerType" IN ('CUSTOMER', 'RESTAURANT', 'MERCHANT', 'DRIVER')),
    "ownerId" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0 CHECK ("balance" >= 0),
    "held" INTEGER NOT NULL DEFAULT 0 CHECK ("held" >= 0),
    "frozenAt" DATETIME,
    "frozenReason" TEXT,
    "frozenBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ("held" <= "balance")
);
CREATE UNIQUE INDEX "Wallet_ownerType_ownerId_key" ON "Wallet"("ownerType", "ownerId");
CREATE INDEX "Wallet_frozenAt_idx" ON "Wallet"("frozenAt");

-- Recharge d'un solde client par mobile money (comme MobilePayment, sans commande).
CREATE TABLE "WalletTopup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT,
    "network" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "amount" INTEGER NOT NULL CHECK ("amount" > 0),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failure" TEXT,
    "approvedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WalletTopup_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "WalletTopup_walletId_createdAt_idx" ON "WalletTopup"("walletId", "createdAt");
CREATE INDEX "WalletTopup_status_createdAt_idx" ON "WalletTopup"("status", "createdAt");
CREATE INDEX "WalletTopup_provider_providerRef_idx" ON "WalletTopup"("provider", "providerRef");

-- Retrait d'un restaurant, d'un marchand ou d'un livreur vers son numéro de reversement.
CREATE TABLE "WalletPayout" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT,
    "network" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" INTEGER NOT NULL CHECK ("amount" > 0),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failure" TEXT,
    "requestedBy" TEXT NOT NULL,
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WalletPayout_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "WalletPayout_walletId_createdAt_idx" ON "WalletPayout"("walletId", "createdAt");
CREATE INDEX "WalletPayout_status_createdAt_idx" ON "WalletPayout"("status", "createdAt");
CREATE INDEX "WalletPayout_provider_providerRef_idx" ON "WalletPayout"("provider", "providerRef");

CREATE TABLE "WalletEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('TOPUP', 'PAYMENT', 'REFUND', 'SALE', 'RELEASE', 'REVERSAL', 'EARNING', 'PAYOUT', 'PAYOUT_BACK', 'ADJUST')),
    "amount" INTEGER NOT NULL DEFAULT 0,
    "heldDelta" INTEGER NOT NULL DEFAULT 0,
    "balanceAfter" INTEGER,
    "heldAfter" INTEGER,
    "key" TEXT NOT NULL,
    "orderId" TEXT,
    "topupId" TEXT,
    "payoutId" TEXT,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ("amount" <> 0 OR "heldDelta" <> 0),
    CONSTRAINT "WalletEntry_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WalletEntry_key_key" ON "WalletEntry"("key");
CREATE INDEX "WalletEntry_walletId_createdAt_idx" ON "WalletEntry"("walletId", "createdAt");
CREATE INDEX "WalletEntry_orderId_idx" ON "WalletEntry"("orderId");

-- Avant d'écrire une ligne : solde connu ; mouvement permis pour ce titulaire et dans ce sens ; pas gelé (sauf ce qui
-- rend ou reprend de l'argent) ; disponible et partie bloquée jamais négatifs.
CREATE TRIGGER "WalletEntry_check" BEFORE INSERT ON "WalletEntry"
BEGIN
    SELECT RAISE(ABORT, 'WALLET_MISSING') WHERE NOT EXISTS (SELECT 1 FROM "Wallet" WHERE "id" = NEW."walletId");
    SELECT RAISE(ABORT, 'WALLET_KIND') FROM "Wallet" WHERE "id" = NEW."walletId" AND NOT (
        (NEW."kind" = 'TOPUP'       AND "ownerType" = 'CUSTOMER' AND NEW."amount" > 0 AND NEW."heldDelta" = 0) OR
        (NEW."kind" = 'PAYMENT'     AND "ownerType" = 'CUSTOMER' AND NEW."amount" < 0 AND NEW."heldDelta" = 0) OR
        (NEW."kind" = 'REFUND'      AND "ownerType" = 'CUSTOMER' AND NEW."amount" > 0 AND NEW."heldDelta" = 0) OR
        (NEW."kind" = 'SALE'        AND "ownerType" IN ('RESTAURANT', 'MERCHANT') AND NEW."amount" > 0 AND NEW."heldDelta" = NEW."amount") OR
        (NEW."kind" = 'RELEASE'     AND "ownerType" IN ('RESTAURANT', 'MERCHANT') AND NEW."amount" = 0 AND NEW."heldDelta" < 0) OR
        (NEW."kind" = 'REVERSAL'    AND "ownerType" IN ('RESTAURANT', 'MERCHANT') AND NEW."amount" < 0 AND NEW."heldDelta" = NEW."amount") OR
        (NEW."kind" = 'EARNING'     AND "ownerType" = 'DRIVER' AND NEW."amount" > 0 AND NEW."heldDelta" = 0) OR
        (NEW."kind" = 'PAYOUT'      AND "ownerType" IN ('RESTAURANT', 'MERCHANT', 'DRIVER') AND NEW."amount" < 0 AND NEW."heldDelta" = 0) OR
        (NEW."kind" = 'PAYOUT_BACK' AND "ownerType" IN ('RESTAURANT', 'MERCHANT', 'DRIVER') AND NEW."amount" > 0 AND NEW."heldDelta" = 0) OR
        (NEW."kind" = 'ADJUST'      AND NEW."amount" <> 0 AND NEW."heldDelta" = 0 AND NEW."createdBy" IS NOT NULL AND length(trim(coalesce(NEW."note", ''))) >= 5)
    );
    SELECT RAISE(ABORT, 'WALLET_FROZEN') FROM "Wallet"
        WHERE "id" = NEW."walletId" AND "frozenAt" IS NOT NULL AND NEW."kind" IN ('TOPUP', 'PAYMENT', 'SALE', 'EARNING', 'PAYOUT');
    SELECT RAISE(ABORT, 'WALLET_HELD') FROM "Wallet"
        WHERE "id" = NEW."walletId" AND "held" + NEW."heldDelta" < 0;
    SELECT RAISE(ABORT, 'WALLET_INSUFFICIENT') FROM "Wallet"
        WHERE "id" = NEW."walletId" AND "balance" + NEW."amount" < "held" + NEW."heldDelta";
END;

-- La ligne écrite, le solde suit dans la même instruction ; les soldes après le mouvement sont notés sur la ligne.
CREATE TRIGGER "WalletEntry_apply" AFTER INSERT ON "WalletEntry"
BEGIN
    UPDATE "Wallet" SET "balance" = "balance" + NEW."amount", "held" = "held" + NEW."heldDelta", "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = NEW."walletId";
    UPDATE "WalletEntry" SET
        "balanceAfter" = (SELECT "balance" FROM "Wallet" WHERE "id" = NEW."walletId"),
        "heldAfter" = (SELECT "held" FROM "Wallet" WHERE "id" = NEW."walletId")
        WHERE "id" = NEW."id";
END;

-- Journal en ajout seul. Seul le déclencheur ci-dessus pose balanceAfter et heldAfter, une fois.
CREATE TRIGGER "WalletEntry_no_update" BEFORE UPDATE ON "WalletEntry"
WHEN NOT (OLD."balanceAfter" IS NULL AND OLD."heldAfter" IS NULL
    AND NEW."id" = OLD."id" AND NEW."walletId" = OLD."walletId" AND NEW."kind" = OLD."kind" AND NEW."amount" = OLD."amount"
    AND NEW."heldDelta" = OLD."heldDelta" AND NEW."key" = OLD."key" AND NEW."orderId" IS OLD."orderId"
    AND NEW."topupId" IS OLD."topupId" AND NEW."payoutId" IS OLD."payoutId" AND NEW."note" IS OLD."note"
    AND NEW."createdBy" IS OLD."createdBy" AND NEW."createdAt" = OLD."createdAt")
BEGIN
    SELECT RAISE(ABORT, 'WALLET_LEDGER_APPEND_ONLY');
END;
CREATE TRIGGER "WalletEntry_no_delete" BEFORE DELETE ON "WalletEntry"
BEGIN
    SELECT RAISE(ABORT, 'WALLET_LEDGER_APPEND_ONLY');
END;

-- Un titulaire ou un solde ne change jamais de main, et un solde n'est jamais effacé.
CREATE TRIGGER "Wallet_owner_fixed" BEFORE UPDATE OF "ownerType", "ownerId" ON "Wallet"
WHEN NEW."ownerType" <> OLD."ownerType" OR NEW."ownerId" <> OLD."ownerId"
BEGIN
    SELECT RAISE(ABORT, 'WALLET_OWNER_FIXED');
END;
CREATE TRIGGER "Wallet_no_delete" BEFORE DELETE ON "Wallet"
BEGIN
    SELECT RAISE(ABORT, 'WALLET_NO_DELETE');
END;

-- Réglages : tout est coupé au départ. Garde-fous acceptés par la direction le 22 décembre 2026.
ALTER TABLE "Settings" ADD COLUMN "walletEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Settings" ADD COLUMN "walletSplitEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Settings" ADD COLUMN "walletTopupMin" INTEGER NOT NULL DEFAULT 500;
ALTER TABLE "Settings" ADD COLUMN "walletTopupMax" INTEGER NOT NULL DEFAULT 50000;
ALTER TABLE "Settings" ADD COLUMN "walletMaxBalance" INTEGER NOT NULL DEFAULT 100000;
ALTER TABLE "Settings" ADD COLUMN "walletDailyTopupMax" INTEGER NOT NULL DEFAULT 100000;
ALTER TABLE "Settings" ADD COLUMN "walletDailyTopupCount" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "Settings" ADD COLUMN "walletPayoutMin" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "Settings" ADD COLUMN "walletDailyPayoutCount" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "Settings" ADD COLUMN "walletAdjustMax" INTEGER NOT NULL DEFAULT 50000;

-- Part des restaurants et marchands sur leur solde (PORTEFEUILLE.md §8) : une commande créditée ainsi n'entre plus dans
-- les relevés ni les reversements de colis, pour ne jamais être payée deux fois.
ALTER TABLE "Order" ADD COLUMN "walletSplitAt" DATETIME;
CREATE INDEX "Order_walletSplitAt_idx" ON "Order"("walletSplitAt");

-- Numéro de retrait changé : retraits bloqués 24 h (§10). La date est posée par la base, quel que soit l'écran qui change
-- le numéro.
ALTER TABLE "Restaurant" ADD COLUMN "payoutPhoneChangedAt" DATETIME;
ALTER TABLE "Merchant" ADD COLUMN "payoutPhoneChangedAt" DATETIME;
ALTER TABLE "Driver" ADD COLUMN "phoneChangedAt" DATETIME;
CREATE TRIGGER "Restaurant_payoutPhone_changed" AFTER UPDATE OF "payoutPhone" ON "Restaurant"
WHEN COALESCE(NEW."payoutPhone", '') <> COALESCE(OLD."payoutPhone", '')
BEGIN
    UPDATE "Restaurant" SET "payoutPhoneChangedAt" = CURRENT_TIMESTAMP WHERE "id" = NEW."id";
END;
CREATE TRIGGER "Merchant_payoutPhone_changed" AFTER UPDATE OF "payoutPhone" ON "Merchant"
WHEN COALESCE(NEW."payoutPhone", '') <> COALESCE(OLD."payoutPhone", '')
BEGIN
    UPDATE "Merchant" SET "payoutPhoneChangedAt" = CURRENT_TIMESTAMP WHERE "id" = NEW."id";
END;
CREATE TRIGGER "Driver_phone_changed" AFTER UPDATE OF "phone" ON "Driver"
WHEN NEW."phone" <> OLD."phone"
BEGIN
    UPDATE "Driver" SET "phoneChangedAt" = CURRENT_TIMESTAMP WHERE "id" = NEW."id";
END;

-- Un seul retrait en cours (en attente ou à l'état inconnu) par solde, imposé par la base (§10).
CREATE UNIQUE INDEX "WalletPayout_one_open" ON "WalletPayout"("walletId") WHERE "status" IN ('PENDING', 'UNKNOWN');

-- Date d'ouverture de la part des pros : les gains des livreurs indépendants passent sur leur solde pour les courses
-- livrées à partir de cette date seulement (les plus anciennes restent payées comme avant). Posée par l'admin.
ALTER TABLE "Settings" ADD COLUMN "walletSplitSince" DATETIME;
