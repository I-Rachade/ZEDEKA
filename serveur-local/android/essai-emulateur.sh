#!/bin/sh
# Essai du serveur local dans l'appli Restaurant, dans un émulateur Android (action GitHub « Serveur local Android ») :
# installe l'APK, y dépose le programme du serveur (comme le bouton « Faire de cet appareil le serveur local »),
# l'active, relance l'appli (le serveur repart tout seul après une mise à jour), puis vérifie l'API et le site.
#
#   sh serveur-local/android/essai-emulateur.sh <app-debug.apk> <programme.zip>
set -eu
APK=$1
ZIP=$2
PKG=com.zedeka.restaurant
adb install -r "$APK"
adb push "$ZIP" /data/local/tmp/programme.zip
printf "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name=\"actif\" value=\"true\" />\n</map>\n" > /tmp/serveur_local.xml
adb push /tmp/serveur_local.xml /data/local/tmp/serveur_local.xml
adb shell chmod 644 /data/local/tmp/programme.zip /data/local/tmp/serveur_local.xml
adb shell "run-as $PKG sh -c 'mkdir -p files/serveur/programme shared_prefs && cd files/serveur/programme && unzip -q -o /data/local/tmp/programme.zip && cd ../../.. && cp /data/local/tmp/serveur_local.xml shared_prefs/serveur_local.xml && ls files/serveur/programme'"
adb logcat -c
# Mise à jour de l'appli : Android prévient l'appli (MY_PACKAGE_REPLACED), qui relance son serveur local activé.
adb install -r "$APK"
sleep 5
# Ouverture de l'appli : relance aussi le serveur local activé.
adb shell am start -W -n $PKG/.MainActivity
adb forward tcp:18080 tcp:8080
ok=""
for i in $(seq 1 90); do
  if curl -fsS -m 5 http://127.0.0.1:18080/api/box/info; then ok=1; break; fi
  sleep 2
done
echo
adb logcat -d | grep -iE "zedeka|serveur|nodejs|libnode|FATAL|AndroidRuntime|ForegroundService|DEBUG  :" | tail -150
adb shell dumpsys activity services $PKG | head -40
[ -n "$ok" ] || { echo "Le serveur local ne répond pas dans l'émulateur"; exit 1; }
erreur=""
for page in /restaurant/connexion /marchand/connexion /serveur-local; do
  code=$(curl -s -o /tmp/page.html -w "%{http_code}" -m 60 "http://127.0.0.1:18080$page")
  echo "$page : $code"
  if [ "$code" != 200 ]; then erreur=1; head -c 1500 /tmp/page.html; echo; fi
done
if [ -n "$erreur" ]; then
  adb logcat -d -s ZedekaServeur:* | tail -120
  exit 1
fi
adb shell dumpsys activity services $PKG | grep -E "ServeurLocalService|isForeground" | head -5
echo "Serveur local Android : OK"
