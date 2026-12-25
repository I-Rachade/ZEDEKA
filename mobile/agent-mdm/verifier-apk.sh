#!/usr/bin/env bash
# Contrôle d'un APK de l'Agent MDM avant publication (CI et à la main, avant de remplacer mdm/public/agent-mdm.apk) :
#  1. refuse un APK « debuggable » (débogage USB = lecture des secrets de l'agent, sortie du mode perdu) ;
#  2. refuse un APK signé avec la clé de TEST du dépôt (publique : n'importe qui pourrait signer une fausse mise à jour) ;
#  3. affiche l'empreinte du certificat au format attendu par AGENT_APK_CHECKSUM (mdm/wrangler.jsonc).
# Usage : ./verifier-apk.sh chemin/vers/app-release.apk   (outils : aapt2 et apksigner du SDK Android, python3)
set -euo pipefail
APK="${1:?Usage : $0 fichier.apk}"
[ -f "$APK" ] || { echo "Fichier introuvable : $APK" >&2; exit 1; }

# Outils du SDK : dans le PATH, sinon dans le build-tools le plus récent de ANDROID_HOME / ANDROID_SDK_ROOT.
tool() {
  if command -v "$1" > /dev/null; then command -v "$1"; return; fi
  local sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  local found
  found=$(ls -d "$sdk"/build-tools/*/ 2>/dev/null | sort -V | tail -1)
  [ -n "$found" ] && [ -x "$found$1" ] && { echo "$found$1"; return; }
  echo "Outil $1 introuvable (SDK Android : build-tools)" >&2; exit 1
}
AAPT2=$(tool aapt2)
APKSIGNER=$(tool apksigner)

# 1. Pas de version de débogage
if "$AAPT2" dump badging "$APK" | grep -q "^application-debuggable"; then
  echo "REFUS : $APK est une version de débogage (android:debuggable=true)." >&2
  exit 1
fi

# 2. Signature valide, et pas avec la clé de test du dépôt
# Empreinte SHA-256 du certificat de mobile/agent-mdm/app/agent-test.keystore (clé publique, mot de passe versionné).
TEST_CERT_SHA256="92c6e73e3bbcfed544318fecfd94a8a3fb2092802b1ea8e70be12facb1bb10bf"
CERTS=$("$APKSIGNER" verify --print-certs "$APK")
# Selon la version d'apksigner, la ligne commence par « Signer #1 », « Signer (minSdkVersion=…) » ou « V2 Signer: ».
CERT=$(printf '%s\n' "$CERTS" | grep -m1 -i 'certificate SHA-256 digest:' | sed 's/.*digest: *//' | tr 'A-F' 'a-f' | tr -d ': ' || true)
if [ -z "$CERT" ]; then
  echo "REFUS : signature illisible. Sortie d'apksigner :" >&2
  printf '%s\n' "$CERTS" | grep -i "signer\|certificate\|verif" >&2 || true
  exit 1
fi
if [ "$CERT" = "$TEST_CERT_SHA256" ]; then
  echo "REFUS : $APK est signé avec la clé de TEST du dépôt (publique)." >&2
  exit 1
fi

# 3. Empreinte pour le QR de mise en service (base64url sans « = »)
CHECKSUM=$(python3 -c 'import base64,sys; print(base64.urlsafe_b64encode(bytes.fromhex(sys.argv[1])).decode().rstrip("="))' "$CERT")
echo "APK accepté : version release, signée avec la clé de production."
echo "Certificat SHA-256 : $CERT"
echo "AGENT_APK_CHECKSUM : $CHECKSUM"
