#!/usr/bin/env bash
# Captures d'écran réelles de Zedeka Service sur l'émulateur Wear OS (appelé par .github/workflows/montre-captures.yml).
# Le faux serveur (faux-serveur.mjs) tourne sur la machine : l'émulateur le voit à http://10.0.2.2:8787.
set -u
PKG=com.zedeka.montre
OUT=${OUT:-captures-out}
mkdir -p "$OUT"
scene() { curl -s "http://127.0.0.1:8787/__scene/$1" >/dev/null; }
shot() { sleep "${2:-7}"; adb exec-out screencap -p > "$OUT/$1.png"; echo "capture $1"; }
page() { adb shell am start -n $PKG/.MainActivity --ei page "$1" >/dev/null; }
battery() { # niveau, en charge (0/1)
  adb shell dumpsys battery unplug
  adb shell dumpsys battery set level "$1"
  # En charge : seulement l'état « en charge », sans brancher (brancher ouvre l'écran de charge de Wear OS).
  if [ "$2" = 1 ]; then adb shell dumpsys battery set status 2; else adb shell dumpsys battery set status 3; fi
}

adb install -r -g app/build/outputs/apk/debug/app-debug.apk
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS || true
adb shell pm grant $PKG android.permission.RECORD_AUDIO || true
adb shell dumpsys deviceidle whitelist +$PKG || true
# Montre déjà appairée au faux serveur, kiosque coupé pour les captures (le kiosque est testé à la fin).
PREFS='<?xml version="1.0" encoding="utf-8" standalone="yes" ?><map><string name="server">http://10.0.2.2:8787</string><string name="token">zwt_exemple</string><string name="watchName">N° 1</string><int name="watchNumber" value="1" /><string name="restaurantName">Restaurant d&apos;exemple</string><string name="waiter">Kossi Agbeko</string><boolean name="onDuty" value="true" /><boolean name="kiosk" value="false" /><int name="screenDelay" value="0" /></map>'
adb shell "run-as $PKG sh -c 'mkdir -p shared_prefs && cat > shared_prefs/montre.xml'" <<< "$PREFS"
adb shell settings put system screen_off_timeout 1800000
adb shell svc power stayon true
adb shell wm size
W=$(adb shell wm size | grep -o '[0-9]*x[0-9]*' | tail -1); WIDTH=${W%x*}; HEIGHT=${W#*x}

# La montre finit de démarrer (« Starting… ») avant la première capture.
for i in $(seq 1 60); do adb shell dumpsys window | grep -q "mCurrentFocus=.*Launcher\|mCurrentFocus=.*sysui\|mCurrentFocus=.*wearable" && break; sleep 3; done
sleep 20
scene calme; battery 76 0
adb shell am start -n $PKG/.MainActivity >/dev/null
sleep 15
adb shell am start -n $PKG/.MainActivity >/dev/null
shot 01-accueil-calme 10
scene appel; shot 02-accueil-une-table-appelle
scene calme; battery 15 0; shot 03-accueil-batterie-faible
battery 42 1; shot 04-accueil-en-charge
battery 76 0
scene appel; page 3; shot 05-tous-les-appels-reponses-rapides
scene calme
# Vrai glissement vers la droite depuis l'accueil : page Talkie.
page 1; sleep 3
adb shell input swipe $((WIDTH/5)) $((HEIGHT/2)) $((WIDTH*4/5)) $((HEIGHT/2)) 200
shot 06-talkie-a-gauche
page 2; shot 07-appeler-a-droite
page 4; shot 08-reglages
scene renfort; page 1; shot 09-renfort-visible
scene plat; shot 10-plat-pret-en-cuisine
scene collegue; shot 11-un-collegue-appelle
scene calme; sleep 6
page 5; shot 12-bilan-du-service
adb shell am force-stop $PKG

# Tuile sur le cadran : ajoutée et montrée par les commandes de débogage des tuiles Wear OS.
adb shell "run-as $PKG sh -c 'cat > shared_prefs/montre.xml'" <<< "$PREFS"
scene appel
adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 8
adb shell am broadcast -a com.google.android.wearable.app.DEBUG_SURFACE --es operation add-tile --ecn component $PKG/.CallsTile
sleep 4
adb shell am broadcast -a com.google.android.wearable.app.DEBUG_SYSUI --es operation show-tile --ei index 0
shot 13-tuile-sur-le-cadran 8

# Redémarrage : Zedeka propriétaire de la montre (kiosque complet), puis la montre redémarre toute seule.
scene calme
adb shell dpm set-device-owner $PKG/.AdminReceiver || echo "propriétaire refusé"
adb shell "run-as $PKG sh -c 'cat > shared_prefs/montre.xml'" <<< "${PREFS/<boolean name=\"kiosk\" value=\"false\" \/>/<boolean name=\"kiosk\" value=\"true\" \/>}"
adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 6
adb reboot
adb wait-for-device
for i in $(seq 1 90); do [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] && break; sleep 2; done
adb shell svc power stayon true
adb shell input keyevent KEYCODE_WAKEUP
shot 14-apres-redemarrage 25
adb shell dumpsys activity activities | grep -m3 -E "topResumedActivity|mResumedActivity" || true
ls -la "$OUT"
