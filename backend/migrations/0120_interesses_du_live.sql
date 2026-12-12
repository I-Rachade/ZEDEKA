-- Vente en live : Zedeka contacte en message privé TikTok les acheteurs sans numéro (paniers sans numéro, questions,
-- articles non reconnus) et note qui l'a fait (décision de Rachade, 12 déc. 2026). Migration additive.
ALTER TABLE "LiveComment" ADD COLUMN "contactedAt" DATETIME;
ALTER TABLE "LiveComment" ADD COLUMN "contactedBy" TEXT;
ALTER TABLE "LiveCart" ADD COLUMN "contactedAt" DATETIME;
ALTER TABLE "LiveCart" ADD COLUMN "contactedBy" TEXT;
