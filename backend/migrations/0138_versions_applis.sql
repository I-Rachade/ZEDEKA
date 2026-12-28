-- Versions des applis Android (écrans validés le 28 décembre 2026) : chaque appli installée dit au serveur sa version
-- à l'ouverture (une ligne par appli et par téléphone), et l'équipe choisit pour chaque appli le message de mise à
-- jour (fenêtre « importante », bandeau « discret » ou aucun). Page Versions des applis de l'admin.
-- Migration additive : deux tables nouvelles, aucune donnée touchée.
CREATE TABLE "AppInstall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "app" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "personName" TEXT NOT NULL,
    "phone" TEXT,
    "version" TEXT NOT NULL,
    "build" INTEGER NOT NULL,
    "platform" TEXT NOT NULL,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "AppInstall_app_deviceId_key" ON "AppInstall"("app", "deviceId");
CREATE INDEX "AppInstall_app_lastSeenAt_idx" ON "AppInstall"("app", "lastSeenAt");

CREATE TABLE "AppUpdateLevel" (
    "app" TEXT NOT NULL PRIMARY KEY,
    "level" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
