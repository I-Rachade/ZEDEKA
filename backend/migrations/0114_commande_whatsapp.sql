-- Commande de repas dans le robot WhatsApp : interrupteur par commerce (éteint par défaut) et commande en cours dans
-- la conversation. Migration additive.
ALTER TABLE "Restaurant" ADD COLUMN "whatsappEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "WhatsappBotSession" ADD COLUMN "food" TEXT;
