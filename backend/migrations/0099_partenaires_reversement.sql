-- Courses Zedeka livrées par les livreurs d'un partenaire (API 2) : l'argent encaissé auprès du client est reversé par
-- le partenaire à Zedeka, puis la course est marquée « versé » dans Finances (décision de Rachade le 8 déc. 2026).
-- Additive : deux colonnes facultatives.
ALTER TABLE "PartnerOrder" ADD COLUMN "remittedAt" DATETIME;
ALTER TABLE "PartnerOrder" ADD COLUMN "remittedBy" TEXT;
