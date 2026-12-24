# Agent MDM (Android)

Application Android native (Java, sans Capacitor) qui relie un téléphone au parc mobile Zedeka
(`mdm/`, en ligne sur <https://zedeka-mdm.poinderecharge.com>). Elle parle exactement le même protocole que le
simulateur `mdm/agent/simulator.mjs` :

1. `POST /agent/enroll` : jeton d'enrôlement (QR code ou code) → jeton de l'appareil
2. `POST /agent/checkin` toutes les 15 min (plus souvent en mode perdu) : inventaire → commandes et politiques
3. `POST /agent/commands/:id/result` : résultat de chaque commande
4. `POST /agent/ping` chaque minute (service permanent) : commandes en attente ? → synchronisation immédiate
5. `POST /agent/unenroll` : l'utilisateur quitte la gestion avec le code de déblocage de l'administrateur

Identifiant : `com.zedeka.mdm`. Android 8.0 minimum.

## Deux façons de l'installer

| | Téléphone personnel ou déjà en service | Téléphone de l'entreprise (neuf ou réinitialisé) |
| --- | --- | --- |
| Installation | APK installé à la main, puis QR code / code | QR code scanné à l'écran d'accueil (6 touches) ou `adb` |
| Rôle Android | Administrateur de l'appareil (activé par l'utilisateur) | Propriétaire de l'appareil (Device Owner) |
| Inventaire, conformité, applis | oui | oui |
| Localiser (sur demande motivée), faire sonner | oui | oui |
| Verrouiller, effacer à distance | oui, si l'utilisateur active l'administration | oui |
| Mode perdu | message + verrouillage + notification | écran bloquant, impossible d'en sortir |
| Code de verrouillage | règles de base imposées, l'utilisateur est invité à renforcer son code | imposé, réinitialisable à distance |
| Installer / désinstaller une appli | proposé à l'utilisateur (notification) | silencieux (APK : empreinte SHA-256 et nom du paquet vérifiés avant installation) |
| Applis interdites | l'utilisateur est invité à les désinstaller | masquées |
| Restrictions (caméra, USB, Bluetooth…) | non | oui |
| Redémarrer à distance | non | oui |
| Quitter la gestion | avec le code de déblocage | avec le code de déblocage |
| Désinstaller l'agent | impossible tant que l'administration est active ; la désactiver verrouille l'écran et déclenche une alerte critique dans la console | bloqué par Android (désinstallation, réinitialisation d'usine et démarrage sans échec interdits) |

Sur un téléphone personnel, l'effacement complet est refusé par l'agent lui-même (seules les données de
l'entreprise peuvent être effacées), en plus du contrôle côté serveur.

## Code de déblocage

Console > fiche de l'appareil > « Code de déblocage » (administrateurs, motif obligatoire, inscrit au journal
d'audit) : code à 8 chiffres valable environ 2 heures. Le téléphone le vérifie même sans réseau (même calcul que
`mdm/src/lib/unlock.ts`, à partir d'un secret propre à l'appareil reçu à l'enrôlement), puis le serveur le
revérifie avant de retirer l'appareil.

Limite d'Android : sur un téléphone non provisionné comme téléphone d'entreprise, l'utilisateur peut toujours
désactiver l'administration dans les réglages (Android ne permet à aucune appli de l'empêcher). L'agent verrouille
alors l'écran et la console reçoit aussitôt une alerte critique. Pour une protection totale, provisionner le
téléphone en propriétaire de l'appareil (voir plus bas).

## Délai des commandes

Un service permanent (notification discrète « Agent MDM actif ») interroge le serveur chaque minute et
synchronise dès qu'une commande attend. Sur Xiaomi, Oppo, Huawei…, autoriser le « fonctionnement en arrière-plan »
(proposé dans l'appli) et le « démarrage automatique », sinon le système met l'agent en veille.

## RGPD

- Avant tout enrôlement, l'appli affiche une notice : ce qui est envoyé, ce qui n'est jamais lu, ce que
  l'entreprise peut faire, les droits de l'utilisateur. Elle reste consultable (« Notice de confidentialité »).
- « Voir les données envoyées » montre le dernier envoi réel.
- Envoyé : nom/modèle, version d'Android, chiffrement, présence d'un code (jamais le code), root, batterie,
  stockage, applications installées par l'utilisateur (nom et version). Pas de numéro de série ni d'IMEI.
- Localisation facultative, jamais continue : uniquement sur commande « Localiser » (motif obligatoire côté
  console) ou en mode perdu ; une notification prévient l'utilisateur à chaque envoi.
- Le jeton de l'appareil n'est ni sauvegardé dans le cloud ni transféré (`allowBackup=false`).

## Construire

L'action GitHub « Agent MDM Android » compile la version de débogage à chaque changement de `mobile/agent-mdm/`
(sans la publier), puis, sur la branche principale ou à la main, construit la version **release** signée avec la clé
de production (onglet Actions, rubrique « Artifacts » : `agent-mdm.apk` et `empreinte.txt`). En local :
`cd mobile/agent-mdm && ./gradlew assembleDebug` (SDK Android 36, JDK 17+).

La version de débogage est signée avec la clé de TEST du dépôt (`app/agent-test.keystore`). Le dépôt est public :
cette clé et son mot de passe sont connus de tous. Elle ne sert qu'aux essais sur un téléphone de test, jamais pour
`mdm/public/agent-mdm.apk` ni pour un téléphone de l'équipe. `./gradlew assembleRelease` échoue tant que
`ZEDEKA_KEYSTORE_FILE`, `ZEDEKA_KEYSTORE_PASSWORD`, `ZEDEKA_KEY_ALIAS` et `ZEDEKA_KEY_PASSWORD` ne sont pas fournis.

`./verifier-apk.sh fichier.apk` refuse un APK « debuggable » ou signé avec la clé de test, et affiche la valeur de
`AGENT_APK_CHECKSUM`. À lancer avant de remplacer `mdm/public/agent-mdm.apk`.

## Clé de production (à faire une fois, par un humain)

1. Créer une clé propre à l'agent MDM, hors du dépôt, et la garder en lieu sûr (coffre de mots de passe) :
   `keytool -genkeypair -v -keystore agent-mdm.jks -alias agent-mdm -keyalg RSA -keysize 4096 -validity 10000`
2. GitHub > Settings > Secrets and variables > Actions : `ZEDEKA_MDM_KEYSTORE_BASE64` (`base64 -w0 agent-mdm.jks`),
   `ZEDEKA_MDM_KEYSTORE_PASSWORD`, `ZEDEKA_MDM_KEY_ALIAS`, `ZEDEKA_MDM_KEY_PASSWORD`.
3. Actions > « Agent MDM Android » > Run workflow. Récupérer `agent-mdm.apk` et `empreinte.txt` dans les Artifacts.
4. Remplacer `mdm/public/agent-mdm.apk` par cet APK et mettre la valeur `AGENT_APK_CHECKSUM` d'`empreinte.txt` dans
   `mdm/wrangler.jsonc` (même PR), puis déployer le MDM.
5. Réenrôler chaque téléphone : Android refuse une mise à jour signée par une autre clé, et un propriétaire de
   l'appareil ne se désinstalle pas. Console > appareil > « Code de déblocage » pour le libérer (ou effacement
   d'usine), puis nouvelle mise en service avec le QR (Console > Enrôlement > « Téléphone d'entreprise verrouillé »).

Perdre cette clé = plus aucune mise à jour possible de l'agent sans réenrôler tout le parc.

## Téléphone de l'entreprise (propriétaire de l'appareil) : vrai blocage

Console > Enrôlement > « Téléphone d'entreprise verrouillé » : génère le QR de mise en service (à usage unique).
Sur un téléphone neuf ou remis à zéro : toucher 6 fois l'écran d'accueil, connecter le Wi-Fi, scanner le QR.
Android télécharge l'agent depuis `https://zedeka-mdm.poinderecharge.com/agent-mdm.apk` (fichier
`mdm/public/agent-mdm.apk`, à remplacer à chaque nouvelle version de l'agent), vérifie sa signature
(`AGENT_APK_CHECKSUM` dans `mdm/wrangler.jsonc`), en fait le propriétaire de l'appareil, puis l'agent s'enrôle seul.

### Téléphone déjà en service, sans remise à zéro (câble USB)

Android accepte de nommer un propriétaire de l'appareil sans remise à zéro, à condition qu'aucun compte
(Google, Xiaomi, Samsung…) ne soit présent sur le téléphone au moment de la commande :

1. Réglages > Comptes : retirer temporairement tous les comptes (Google, Xiaomi…).
2. Activer les options pour les développeurs et le débogage USB (sur Xiaomi, aussi « Débogage USB (paramètres de sécurité) »).
3. Sur l'ordinateur (outils `adb`) : `adb shell dpm set-device-owner com.zedeka.mdm/.AdminReceiver`
4. Remettre les comptes. Ouvrir Agent MDM : « Niveau de contrôle : Contrôle complet ».

Le téléphone garde son enrôlement ; à la synchronisation suivante, la désinstallation, la remise à zéro, le
démarrage sans échec et le débogage USB sont bloqués.

### Commandes manuelles

Sur un téléphone de test réinitialisé, sans compte Google :

```
adb install app-debug.apk
adb shell dpm set-device-owner com.zedeka.mdm/.AdminReceiver
```

En production, à l'écran d'accueil d'un téléphone réinitialisé, toucher 6 fois l'écran puis scanner un QR code
qui contient :

```json
{
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": "com.zedeka.mdm/.AdminReceiver",
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": "https://…/agent-mdm.apk",
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": "ksbnPju8_tVEMY_s_ZSoo_sgkoArHqjnC-EvrLG7EL8",
  "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
    "server": "https://zedeka-mdm.poinderecharge.com",
    "enrollment_token": "<jeton d'enrôlement créé dans la console>"
  }
}
```

La somme de contrôle ci-dessus est celle de la clé de TEST (téléphone de test seulement) ; en production, prendre
celle affichée par `verifier-apk.sh` pour l'APK release. L'agent
devient propriétaire de l'appareil et s'enrôle seul avec le jeton.

## Limites connues

- Téléphone en veille profonde : la sonde peut ralentir ; les commandes arrivent au réveil ou à la synchronisation suivante.
- La lecture du QR code passe par les services Google Play ; sans eux, saisir le code à la main.
- iPhone : plus tard (profil MDM Apple déjà prévu côté serveur).
