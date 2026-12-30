#!/bin/sh
# Double-clic dans le Finder : ouvre le Terminal et installe le serveur local Zedeka sur ce Mac.
# Le Mac demande son mot de passe (celui de la session) : il sert à lancer le serveur au démarrage.
cd "$(dirname "$0")" || exit 1
sudo /bin/sh ./installer-mac.sh "$(id -un)"
status=$?
echo ""
echo "Vous pouvez fermer cette fenêtre."
exit $status
