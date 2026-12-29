#!/bin/sh
# Installe le serveur local Zedeka sur un Mac (puce Apple M1 ou plus récente, macOS 13 ou plus récent).
# Lancé par INSTALLER.command (double-clic), en administrateur, avec le nom de l'utilisateur du Mac.
# - copie le programme dans /Users/Shared/ZedekaServeur/programme (les données restent dans .../donnees)
# - lance le serveur au démarrage du Mac, même sans session ouverte, et le relance s'il s'arrête
# - autorise le serveur dans le pare-feu du Mac (s'il est activé)
# - empêche la mise en veille quand le Mac est branché
set -e
if [ "$(id -u)" != "0" ]; then
  echo "Lancez l'installation par un double-clic sur INSTALLER.command."
  exit 1
fi
user="${1:-$SUDO_USER}"
if [ -z "$user" ] || [ "$user" = "root" ]; then
  echo "Utilisateur du Mac inconnu : lancez l'installation par un double-clic sur INSTALLER.command."
  exit 1
fi
if [ "$(uname -m)" != "arm64" ]; then
  echo "Ce paquet est pour les Mac à puce Apple (M1 ou plus récent). Ce Mac a un processeur Intel."
  exit 1
fi
source="$(cd "$(dirname "$0")" && pwd)"
base="/Users/Shared/ZedekaServeur"
target="$base/programme"
data="$base/donnees"
plist="/Library/LaunchDaemons/com.zedeka.serveur.plist"

echo "Arrêt de l'ancienne version (s'il y en a une)…"
launchctl bootout system "$plist" 2>/dev/null || true

echo "Copie du programme…"
mkdir -p "$target" "$data"
rsync -a --delete --exclude donnees "$source/" "$target/"
# Le Mac bloque les fichiers venus d'Internet : on lève ce blocage pour le programme copié.
xattr -dr com.apple.quarantine "$target" 2>/dev/null || true
chown -R "$user" "$base"
chmod +x "$target/demarrer.sh" "$target/node/node"

echo "Lancement automatique au démarrage du Mac…"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.zedeka.serveur</string>
  <key>ProgramArguments</key><array><string>$target/demarrer.sh</string></array>
  <key>WorkingDirectory</key><string>$target</string>
  <key>UserName</key><string>$user</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ZEDEKA_BOX_DATA</key><string>$data</string>
    <key>PORT</key><string>8080</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>StandardOutPath</key><string>$data/journal.txt</string>
  <key>StandardErrorPath</key><string>$data/journal.txt</string>
</dict>
</plist>
PLIST
chown root:wheel "$plist"
chmod 644 "$plist"

echo "Pare-feu du Mac : serveur autorisé…"
fw=/usr/libexec/ApplicationFirewall/socketfilterfw
if [ -x "$fw" ]; then
  "$fw" --add "$target/node/node" >/dev/null 2>&1 || true
  "$fw" --unblockapp "$target/node/node" >/dev/null 2>&1 || true
fi

echo "Pas de mise en veille quand le Mac est branché…"
pmset -c sleep 0 >/dev/null 2>&1 || true

launchctl bootstrap system "$plist"
sleep 8
ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "adresse-du-mac")"
echo ""
echo "Serveur local Zedeka installé."
echo "Sur les tablettes, les téléphones et les POS : adresse  $ip:8080"
echo "Étape suivante : relier ce serveur au commerce avec le code de l'équipe Zedeka (page qui s'ouvre)."
echo "Sur ce Mac : http://localhost:8080/restaurant (restaurant, boutique) ou http://localhost:8080/marchand (marchand)"
echo "Réglages (imprimantes, clé USB de sauvegarde) : $data/box.json, puis redémarrer le Mac."
sudo -u "$user" open "http://localhost:8080/serveur-local" 2>/dev/null || true
