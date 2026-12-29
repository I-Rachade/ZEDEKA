#!/bin/sh
# Serveur local Zedeka (Linux, Raspberry Pi) : API, temps réel, impression et site sur le port 8080.
cd "$(dirname "$0")"
export ZEDEKA_BOX_DATA="${ZEDEKA_BOX_DATA:-$HOME/zedeka-donnees}"
export ZEDEKA_MIGRATIONS="$PWD/app/migrations"
export ZEDEKA_SITE_DIR="$PWD/site"
export PORT="${PORT:-8080}"
mkdir -p "$ZEDEKA_BOX_DATA"
exec node app/box.mjs
