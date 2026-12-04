-- Heure limite de remise des espèces du jour par les livreurs, prévue par les contrats (salarié art. 7, indépendant
-- art. 6) : réglage de l'admin, 0 tant que le directeur ne l'a pas fixée. Rappel au livreur et alerte à l'équipe
-- une fois par jour (additive).
ALTER TABLE "Settings" ADD COLUMN "cashRemitHour" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Driver" ADD COLUMN "cashRemindedOn" TEXT;
