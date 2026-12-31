#!/bin/sh
# SQLite pour le serveur local Android (better-sqlite3 compilé pour Node.js pour Android, nodejs-mobile).
# Même code et mêmes options que le module npm (binding.gyp, deps/defines.gypi), compilé sans node-gyp.
#
#   sh serveur-local/android/sqlite.sh <dossier better-sqlite3> <dossier libnode> <sortie> [abi...]
#
# <dossier libnode> : include/node/ et bin/<abi>/libnode.so de nodejs-mobile (app/libnode de l'appli Restaurant).
# Sortie : <sortie>/<abi>/libbetter_sqlite3.so, que Gradle met dans l'APK (app/natif).
# Sans ANDROID_NDK_HOME : compile pour cet ordinateur (essai de la recette avec un Node 18 ordinaire).
set -eu
SRC=$1
NODE=$2
OUT=$3
shift 3
ABIS=${*:-arm64-v8a armeabi-v7a x86_64}
API=24
DEFS=$(sed -n "s/^ *'\([A-Z0-9_]*\(=[^']*\)\{0,1\}\)',$/-D\1/p" "$SRC/deps/defines.gypi" | tr '\n' ' ')
COMMON="-O3 -fPIC -fvisibility=hidden -DNDEBUG -DNODE_GYP_MODULE_NAME=better_sqlite3 -DBUILDING_NODE_EXTENSION -D_LARGEFILE_SOURCE -D_FILE_OFFSET_BITS=64"

if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  mkdir -p "$OUT/hote"
  cc -std=c99 -w $COMMON $DEFS -c "$SRC/deps/sqlite3/sqlite3.c" -o "$OUT/hote/sqlite3.o"
  c++ -std=c++20 $COMMON $DEFS -I"$NODE/include/node" -I"$SRC/deps/sqlite3" -shared "$SRC/src/better_sqlite3.cpp" "$OUT/hote/sqlite3.o" \
    -Wl,-Bsymbolic -o "$OUT/hote/better_sqlite3.node"
  echo "$OUT/hote/better_sqlite3.node"
  exit 0
fi

BIN=$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin
for ABI in $ABIS; do
  case $ABI in
    arm64-v8a) T=aarch64-linux-android ;;
    armeabi-v7a) T=armv7a-linux-androideabi ;;
    x86_64) T=x86_64-linux-android ;;
    *) echo "processeur inconnu : $ABI" >&2; exit 1 ;;
  esac
  mkdir -p "$OUT/$ABI"
  "$BIN/clang" --target=$T$API -std=c99 -w $COMMON $DEFS -c "$SRC/deps/sqlite3/sqlite3.c" -o "$OUT/$ABI/sqlite3.o"
  "$BIN/clang++" --target=$T$API -std=c++20 $COMMON $DEFS -I"$NODE/include/node" -I"$SRC/deps/sqlite3" -shared \
    "$SRC/src/better_sqlite3.cpp" "$OUT/$ABI/sqlite3.o" -L"$NODE/bin/$ABI" -lnode -llog \
    -Wl,-Bsymbolic -Wl,--exclude-libs,ALL -Wl,-z,max-page-size=16384 -o "$OUT/$ABI/libbetter_sqlite3.so"
  "$BIN/llvm-strip" --strip-unneeded "$OUT/$ABI/libbetter_sqlite3.so"
  rm "$OUT/$ABI/sqlite3.o"
  ls -l "$OUT/$ABI/libbetter_sqlite3.so"
done
