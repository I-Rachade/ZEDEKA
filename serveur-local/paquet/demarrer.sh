#!/bin/sh
# Serveur local Zedeka (Mac, Linux, Raspberry Pi) : API, temps réel, impression et site sur le port 8080.
# Sur Mac, installer-mac.sh le lance au démarrage avec ZEDEKA_BOX_DATA=/Users/Shared/ZedekaServeur/donnees.
cd "$(dirname "$0")"
export ZEDEKA_BOX_DATA="${ZEDEKA_BOX_DATA:-$HOME/zedeka-donnees}"
export ZEDEKA_MIGRATIONS="$PWD/app/migrations"
export ZEDEKA_SITE_DIR="$PWD/site"
export PORT="${PORT:-8080}"
mkdir -p "$ZEDEKA_BOX_DATA"
# Node.js fourni dans le paquet (Mac) s'il est là, sinon celui du système.
if [ -x "$PWD/node/node" ]; then NODE="$PWD/node/node"; else NODE=node; fi
exec "$NODE" app/box.mjs
