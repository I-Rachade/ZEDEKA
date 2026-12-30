-- Mode kiosque des montres (30 décembre 2026, demande de Rachade) : le serveur ne quitte pas l'appli Zedeka Service.
-- Pour en sortir, la montre demande un code de 6 chiffres affiché au gérant sur la page Montres des serveurs.
-- Migration additive : une colonne, aucune donnée touchée.

ALTER TABLE "Restaurant" ADD COLUMN "watchExitCode" TEXT;
