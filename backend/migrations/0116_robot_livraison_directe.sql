-- Robot WhatsApp : colis et courses créés par le robot après le « Confirmer » du client (destinataire, prénom, qui
-- paie, gardés le temps de la conversation). Migration additive.
ALTER TABLE "WhatsappBotSession" ADD COLUMN "delivery" TEXT;
