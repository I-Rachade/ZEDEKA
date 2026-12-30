# Installe le serveur local Zedeka sur un PC Windows 10/11. Double-clic sur INSTALLER.cmd (qui lance ce script en
# administrateur), ou clic droit > « Exécuter avec PowerShell » en administrateur.
# - copie le programme dans C:\ZedekaServeur\programme (les données restent dans C:\ZedekaServeur\donnees)
# - lance le serveur au démarrage du PC, même sans session ouverte, et le relance s'il s'arrête
# - ouvre les ports 8080 et 8443 (https) sur le réseau privé du restaurant seulement
$ErrorActionPreference = "Stop"
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host "Relancez ce script en administrateur (clic droit > Exécuter en tant qu'administrateur)." -ForegroundColor Red
  exit 1
}
$source = Split-Path -Parent $MyInvocation.MyCommand.Path
$target = "C:\ZedekaServeur\programme"
$data = "C:\ZedekaServeur\donnees"
New-Item -ItemType Directory -Force -Path $target, $data | Out-Null

Write-Host "Arrêt de l'ancienne version (s'il y en a une)…"
Stop-ScheduledTask -TaskName "Zedeka Serveur" -ErrorAction SilentlyContinue
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$target*" } | Stop-Process -Force

Write-Host "Copie du programme…"
robocopy $source $target /MIR /XD donnees /NFL /NDL /NJH /NJS | Out-Null

Write-Host "Lancement automatique au démarrage du PC…"
$action = New-ScheduledTaskAction -Execute "$target\demarrer.cmd" -WorkingDirectory $target
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
Register-ScheduledTask -TaskName "Zedeka Serveur" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null

Write-Host "Pare-feu : ports 8080 et 8443 (https, micro des appels et du talkie) ouverts sur le réseau privé…"
Remove-NetFirewallRule -DisplayName "Zedeka Serveur" -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "Zedeka Serveur" -Direction Inbound -Protocol TCP -LocalPort 8080,8443 -Profile Private,Domain -Action Allow | Out-Null

Write-Host "Ne pas mettre le PC en veille (secteur)…"
powercfg /change standby-timeout-ac 0

Start-ScheduledTask -TaskName "Zedeka Serveur"
Start-Sleep -Seconds 8
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } | Select-Object -First 1).IPAddress
Write-Host ""
Write-Host "Serveur local Zedeka installé." -ForegroundColor Green
Write-Host "Sur les tablettes, les téléphones et les POS : adresse  $ip`:8080" -ForegroundColor Green
Write-Host "Étape suivante : relier ce serveur au commerce avec le code de l'équipe Zedeka (page qui s'ouvre)."
Write-Host "Sur ce PC : http://localhost:8080/restaurant (restaurant, boutique) ou http://localhost:8080/marchand (marchand)"
Write-Host "Réglages (imprimantes, clé USB de sauvegarde) : $data\box.json, puis redémarrer le PC."
Start-Process "http://localhost:8080/serveur-local"
