#!/bin/sh
# Prépare le code natif du serveur local pour l'appli Restaurant Android, avant ./gradlew :
#   - Node.js pour Android (nodejs-mobile) dans mobile/restaurant/android/app/libnode ;
#   - SQLite (better-sqlite3, même version que le serveur, backend/package-lock.json) compilé pour Android dans
#     mobile/restaurant/android/app/natif/<processeur>/libbetter_sqlite3.so, et sa version dans natif/version.txt.
# Il faut le NDK Android (ANDROID_NDK_HOME ; déjà installé sur les machines GitHub).
#
#   sh serveur-local/android/preparer.sh [processeurs]     (par défaut : arm64-v8a armeabi-v7a x86_64)
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP=$ROOT/mobile/restaurant/android/app
NODEJS_MOBILE=18.20.4
ABIS=${*:-arm64-v8a armeabi-v7a x86_64}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if [ ! -f "$APP/libnode/include/node/node.h" ]; then
  echo "> Node.js pour Android $NODEJS_MOBILE"
  curl -fsSL -o "$TMP/node.zip" "https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v$NODEJS_MOBILE/nodejs-mobile-v$NODEJS_MOBILE-android.zip"
  mkdir -p "$TMP/node" && (cd "$TMP/node" && unzip -q ../node.zip)
  rm -rf "$APP/libnode" && mkdir -p "$APP/libnode/bin"
  cp -R "$TMP/node/include" "$APP/libnode/"
  for ABI in arm64-v8a armeabi-v7a x86_64; do cp -R "$TMP/node/bin/$ABI" "$APP/libnode/bin/"; done
fi

V=$(node -p "require('$ROOT/backend/package-lock.json').packages['node_modules/better-sqlite3'].version")
echo "> SQLite (better-sqlite3 $V) pour $ABIS"
(cd "$TMP" && npm pack --silent "better-sqlite3@$V" >/dev/null && tar xzf better-sqlite3-*.tgz)
rm -rf "$APP/natif"
sh "$ROOT/serveur-local/android/sqlite.sh" "$TMP/package" "$APP/libnode" "$APP/natif" $ABIS
echo "$V" > "$APP/natif/version.txt"
