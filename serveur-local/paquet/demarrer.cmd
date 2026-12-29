@echo off
rem Serveur local Zedeka : lance l'API, le temps réel, l'impression et le site (port 8080).
rem Données : C:\ZedekaServeur\donnees (base, réglages box.json, sauvegardes). Ne pas supprimer ce dossier.
cd /d "%~dp0"
if "%ZEDEKA_BOX_DATA%"=="" set ZEDEKA_BOX_DATA=C:\ZedekaServeur\donnees
if not exist "%ZEDEKA_BOX_DATA%" mkdir "%ZEDEKA_BOX_DATA%"
set ZEDEKA_MIGRATIONS=%~dp0app\migrations
set ZEDEKA_SITE_DIR=%~dp0site
if "%PORT%"=="" set PORT=8080
if exist "%~dp0node\node.exe" (set NODE="%~dp0node\node.exe") else (set NODE=node)
%NODE% app\box.mjs >> "%ZEDEKA_BOX_DATA%\journal.txt" 2>&1
