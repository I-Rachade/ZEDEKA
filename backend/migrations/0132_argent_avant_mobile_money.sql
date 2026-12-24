-- Argent, avant l'ouverture du mobile money (revue du 24 décembre 2026). Migration additive : une colonne par table
-- pour les PIN, une colonne et un index sur les paiements, deux tables nouvelles, aucune donnée touchée.

-- Une seule demande de paiement en attente par commande : deux appuis ou deux écrans ne font pas deux demandes sur le
-- téléphone du client. Index partiel : les anciennes demandes (refusées, expirées, payées) ne comptent pas.
CREATE UNIQUE INDEX "MobilePayment_orderId_pending_key" ON "MobilePayment"("orderId") WHERE "status" = 'PENDING';

-- Paiement déjà noté « à rembourser » (commande annulée, ou payée deux fois) : noté une seule fois par paiement,
-- même si la notification du fournisseur et l'annulation arrivent en même temps.
ALTER TABLE "MobilePayment" ADD COLUMN "refundNotedAt" DATETIME;

-- PIN à 4 chiffres : essais faux cumulés, remis à zéro seulement par une connexion réussie (ou un code SMS vérifié,
-- ou un nouveau PIN donné par l'équipe). Ils fixent la durée du blocage : 15 min, 1 h, 24 h, puis code SMS.
ALTER TABLE "Customer" ADD COLUMN "pinFailTotal" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Driver" ADD COLUMN "pinFailTotal" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Restaurant" ADD COLUMN "pinFailTotal" INTEGER NOT NULL DEFAULT 0;

-- Utilisation réservée d'un code promo ou d'une livraison offerte, avant la création de la commande : la clé unique
-- (ex. « PROMO:<code>:<client>:1 ») empêche deux commandes envoyées en même temps de prendre la même utilisation.
-- orderId posé une fois la commande créée ; la réservation se libère si la commande est annulée ou jamais créée.
CREATE TABLE "UsageClaim" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "UsageClaim_orderId_idx" ON "UsageClaim"("orderId");

-- Sécurité de l'admin, à part de "Settings" (déjà à 100 colonnes, la limite de D1). adminSessionsValidFrom : les
-- jetons du directeur (mot de passe ADMIN_PASSWORD) émis avant cette heure sont refusés.
CREATE TABLE "AdminSecurity" (
    "id" INTEGER NOT NULL PRIMARY KEY DEFAULT 1,
    "adminSessionsValidFrom" DATETIME
);
