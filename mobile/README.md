# Applications mobiles Zedeka (Android et iOS)

Chaque application est une coque [Capacitor](https://capacitorjs.com) qui ouvre le site en ligne : une
correction publiée sur `zedeka.poinderecharge.com` arrive aussitôt dans l'application, sans nouvelle version
sur les stores. Seul ce qui touche au téléphone (icône, permissions, plugins natifs) demande une mise à jour.

| Application | Dossier | Ouvre | Identifiant |
| --- | --- | --- | --- |
| Client | `client/` | `https://zedeka.poinderecharge.com/app` | `com.zedeka.client` |
| Livreur | `livreur/` | `https://zedeka.poinderecharge.com/livreur` | `com.zedeka.livreur` |
| Équipe | `equipe/` | `https://zedeka.poinderecharge.com/livreur` (livreurs salariés : Courses, Équipe, Messages, Appels, Profil) | `com.zedeka.equipe` |
| Restaurant | `restaurant/` | serveur local du restaurant s'il est réglé et répond (`www/index.html`, voir `serveur-local/README.md`), sinon `https://zedeka.poinderecharge.com/restaurant` | `com.zedeka.restaurant` |
| Admin | `admin/` | `https://zedeka.poinderecharge.com/admin` | `com.zedeka.admin` |
| Marchand | `marchand/` | `https://zedeka.poinderecharge.com/marchand` | `com.zedeka.marchand` |
| Borne | `borne/` | `https://zedeka.poinderecharge.com/borne` (lien de la borne gardé sur la tablette) | `com.zedeka.borne` |
| Avis | `avis/` | `https://zedeka.poinderecharge.com/avis` (lien de la tablette d'avis gardé sur la tablette) | `com.zedeka.avis` |
| Agent MDM | `agent-mdm/` | application native, parc mobile `zedeka-mdm.poinderecharge.com` (voir `agent-mdm/README.md`) | `com.zedeka.mdm` |

L'identifiant ne peut plus changer une fois l'application publiée.

## Ce que fait l'application client

- Ouvre `/app` en plein écran, portrait, avec l'icône et l'écran de démarrage Zedeka (vert, logo Z).
- Les liens vers d'autres sites (WhatsApp, `wa.me`) s'ouvrent dans l'application correspondante.
- Sans réseau au démarrage : page « Pas de connexion » avec un bouton Réessayer (`client/www/hors-ligne.html`).
- Position : demandée par le téléphone (Android et iOS) pour l'adresse et le tri « Près de moi ».
- La proposition « Ajouter à l'écran d'accueil » du site ne s'affiche pas dans l'application.
- Notifications de suivi (Firebase, comme les applications livreur et restaurant) : commande acceptée, prête (à
  emporter ou à table), livreur en route, commande remise ou livrée, annulation. Le client connecté les active depuis
  le suivi d'une commande ou son profil ; le jeton est enregistré par `POST /api/customer/push/native`. Dans le
  navigateur, les mêmes notifications passent par Web Push. Les commandes passées sans compte n'en reçoivent pas.

## Application admin (back-office)

Coque identique à l'application restaurant, autour du back-office `/admin` : connexion de l'équipe Zedeka, tableau de
bord, commandes, répartition, livreurs, finances. L'écran peut tourner (tablette). Pas de permission de position.
Les alertes de l'équipe (nouvelle commande, demande, restaurant fermé…) passent par Firebase dès que l'application
`com.zedeka.admin` est enregistrée dans le projet Firebase (voir « Brancher Firebase », étape 2) : on les active depuis
la cloche du back-office, le jeton est enregistré par `POST /api/admin/push/native`. Tant que ce n'est pas fait,
l'application fonctionne et le fil de notifications du back-office reste disponible, sans alerte téléphone verrouillé.

## Application Équipe (livreurs salariés)

Coque identique à l'application livreur, autour du même site `/livreur`. Un livreur salarié (`employment` STAFF) y
voit ses courses, le tableau « Qui fait quoi », les messages de l'équipe (fil général, fils des courses, messages
privés, photos, vocaux, position), les appels et son profil. L'appli ajoute `ZedekaEquipe` à son agent utilisateur :
le site la reconnaît (`inTeamApp`, `frontend/src/lib/native.ts`) et dit à un livreur indépendant d'utiliser plutôt
l'appli Zedeka Livreur. Les livreurs indépendants gardent `com.zedeka.livreur`.
Les alertes natives (nouvelle course, messages, appels qui sonnent) viennent quand `com.zedeka.equipe` est ajoutée
au projet Firebase (voir « Brancher Firebase », étape 2) et que son `google-services.json` est placé dans
`mobile/equipe/android/app/`. Tant que ce n'est pas fait, l'appli s'installe et fonctionne sans alerte téléphone
verrouillé. Pas encore de version iPhone.

## Applications tablette : borne de commande et tablette d'avis

Coques identiques, pour une tablette posée au comptoir ou à la sortie. L'écran reste allumé tant que l'application est
ouverte, pas de permission de position ni d'alerte. Au premier lancement, `/borne` ou `/avis` demande de coller le lien
créé dans l'espace restaurant (Tables et QR codes, ou Avis clients) ; il est gardé sur la tablette, qui rouvre ensuite
directement la borne ou la tablette d'avis. Un lien changé ou arrêté ramène à cet écran ; `?changer` force un autre lien.

## Application marchand (e-commerce)

Coque identique, autour de l'espace marchand `/marchand` : boutiques en ligne qui envoient leurs colis (envoi groupé,
contre-remboursement, ramassage). Position demandée pour placer la boutique et les points de livraison sur la carte.
Pas encore de `google-services.json` : les alertes natives viendront quand `com.zedeka.marchand` sera ajoutée au
projet Firebase (même étape 2 que l'admin).

## Imprimantes de tickets (Restaurant, Marchand, Borne)

Plugin natif `ZedekaPrinter` (`PrinterPlugin.java`, même fichier dans les trois applications, seul le paquet change) :
le site prépare le ticket ESC/POS (`frontend/src/lib/printing/`) et l'application l'envoie.

- **Wi-Fi ou Ethernet** : connexion TCP au port 9100 de l'imprimante (adresses du réseau local seulement :
  10.x, 172.16-31.x, 192.168.x).
- **Bluetooth** : imprimante appairée dans les réglages du téléphone, profil série (SPP). Android 12 et plus demande
  « Appareils à proximité » (`BLUETOOTH_CONNECT`) la première fois.
- **USB** : imprimante branchée avec un câble OTG (mode hôte USB) ; Android demande l'accès la première fois.
- Réglage par appareil (localStorage) : pages `/restaurant/imprimantes`, `/marchand/imprimantes`, `/borne/imprimante`.
- iPhone et iPad : pas encore (Bluetooth classique impossible sur iOS, voir l'étude dans le fil du projet).

## Alertes natives (livreur, restaurant, client et admin)

Même principe que l'application client, avec en plus les notifications Firebase (plugin
`@capacitor-firebase/messaging`) : la nouvelle course (livreur) ou la nouvelle commande (restaurant) sonne même
téléphone verrouillé, ce que les notifications du navigateur font mal, surtout sur iPhone.

- Le site reconnaît l'application : « Activer les alertes » (bandeau ou profil) demande l'autorisation du
  téléphone et enregistre le jeton Firebase auprès de l'API (`POST /api/<espace>/push/native`).
- Sur Android, les alertes passent par le canal « Alertes Zedeka » (importance maximale, son, vibration,
  visible écran verrouillé) ; sur iPhone, elles sont « urgentes » (time-sensitive).
- Toucher la notification ouvre la page concernée.
- Appels entrants dans l'appli (version 2.1.0 et plus : client, livreur, restaurant, admin, marchand) : le serveur
  envoie un message de données Firebase, et l'application (`ZedekaMessagingService`, `CallRinger`, à l'identique dans
  chaque application) montre l'appel sur le canal « Appels Zedeka » avec la sonnerie du téléphone répétée jusqu'à la
  réponse, 45 s au plus. Fin de l'appel ailleurs : la sonnerie s'arrête, « Appel manqué » reste, muet (canal « Appels
  manqués »). Le site reconnaît ces applications (plugin `ZedekaRinger`) et le dit au serveur avec le jeton
  (`ringer: true`) ; les anciennes reçoivent la notification habituelle.
- Le restaurant peut tourner l'écran (tablette) ; le livreur reste en portrait.

### Brancher Firebase (une fois, gratuit)

1. Projet Firebase « Zedeka » (`zedeka-60ee1`, offre Spark gratuite) : <https://console.firebase.google.com>.
2. Les trois applications Android (`com.zedeka.client`, `com.zedeka.livreur`, `com.zedeka.restaurant`) y sont
   enregistrées et leur `google-services.json` est déjà dans `mobile/<app>/android/app/` (configuration publique,
   pas un secret ; les secrets `FIREBASE_*_JSON` de l'action Play Store ne servent plus qu'à le remplacer).
   Application admin : ajouter une application Android `com.zedeka.admin` (« Zedeka Admin ») dans le même projet,
   télécharger le nouveau `google-services.json` et le placer dans `mobile/admin/android/app/`. Même chose pour
   l'application équipe : `com.zedeka.equipe` (« Zedeka Équipe »), fichier dans `mobile/equipe/android/app/`.
3. Ajouter trois applications iOS (mêmes identifiants) et placer chaque `GoogleService-Info.plist` dans
   `mobile/<app>/ios/App/App/` (dans Xcode : glisser le fichier dans le dossier App, cible App cochée).
4. iPhone : dans le compte Apple Developer, créer une clé APNs (Certificates, Identifiers & Profiles > Keys,
   « Apple Push Notifications service ») et l'envoyer dans Firebase (Paramètres du projet > Cloud Messaging).
   Dans Xcode, la capacité « Push Notifications » est déjà déclarée (`App.entitlements`).
5. API : Paramètres du projet > Comptes de service > « Générer une nouvelle clé privée », puis mettre tout le
   contenu du fichier JSON dans le secret `FCM_SERVICE_ACCOUNT` du Worker `zedeka-api`
   (`npx wrangler secret put FCM_SERVICE_ACCOUNT`).

Sans ces fichiers, les applications s'installent et fonctionnent, mais les alertes natives restent coupées
(les notifications du navigateur continuent de marcher sur le site).

## Nouvelle version : prévenir les applis installées

Après chaque release (étiquette `vX.Y.Z`, action « Release »), mettre la version, son numéro Android (1.2.3 donne 10203),
la date et ce qui change dans `LATEST_APK` (`frontend/src/lib/appRelease.ts`). Les applis plus anciennes montrent alors
le message de mise à jour (`frontend/src/components/AppUpdate.tsx`), qui télécharge l'APK de la release GitHub. Le
réglage du message et la liste des personnes pas à jour sont dans l'admin, page « Versions des applis ».

## Construire

APK Android de test : chaque changement de `mobile/` lance l'action GitHub « Apps Android » ;
les APK se téléchargent dans l'onglet Actions, rubrique « Artifacts », et s'installe sur un téléphone Android
(autoriser l'installation depuis cette source).

Sur un ordinateur (remplacer `client` par `livreur`, `restaurant`, `admin` ou `marchand`) :

```bash
cd mobile/client
npm install
npx cap sync
npx cap open android   # Android Studio : Build > Generate Signed App Bundle pour le Play Store
npx cap open ios       # Xcode (Mac obligatoire) : Product > Archive pour l'App Store
```

Icônes et écran de démarrage : les images sources sont dans `client/assets/` ; après modification,
`npm run assets` puis `npx cap sync`.

## Publier

### Google Play

1. Compte développeur Google Play (25 $ une fois) : <https://play.google.com/console/signup>.
2. Créer une clé de signature (une par application) (Android Studio, *Generate Signed App Bundle*, ou `keytool`) et la garder en
   lieu sûr : sans elle, plus de mise à jour possible (ou activer « Play App Signing », recommandé).
3. Dans la Play Console : créer chaque application (« Zedeka », « Zedeka Livreur », « Zedeka Restaurant »), remplir la fiche (description, captures, icône
   512 × 512, image de présentation 1024 × 500), la politique de confidentialité
   (`https://zedeka.poinderecharge.com/app/confidentialite`), le questionnaire de contenu et la section
   « Sécurité des données » (numéro de téléphone, adresse, position).
4. Envoyer le fichier `.aab` en test interne, puis en production. Un compte personnel récent doit d'abord
   faire tester l'application par 12 personnes pendant 14 jours avant la production (pour chaque application ; un compte d'entreprise en est dispensé).

#### Construire les `.aab` signés

L'action GitHub « Apps Android : Play Store » (onglet Actions > Run workflow, choisir la version affichée)
construit les quatre `.aab` signés ; ils se téléchargent dans la rubrique « Artifacts ». Le numéro de version
(`versionCode`) augmente tout seul à chaque exécution, comme l'exige le Play Store.

Secrets GitHub à créer une fois (Settings > Secrets and variables > Actions) :
`ZEDEKA_UPLOAD_KEYSTORE_BASE64` (la clé d'envoi `.jks` en base64), `ZEDEKA_KEYSTORE_PASSWORD`, `ZEDEKA_KEY_ALIAS`,
`ZEDEKA_KEY_PASSWORD`. Facultatif pour les alertes natives : `FIREBASE_CLIENT_JSON`, `FIREBASE_LIVREUR_JSON`, `FIREBASE_RESTAURANT_JSON` et `FIREBASE_ADMIN_JSON`
(contenu de chaque `google-services.json`). La clé ne doit jamais être mise dans le dépôt (`*.jks` est ignoré).

### App Store (iPhone)

1. Compte Apple Developer (99 $ par an) : <https://developer.apple.com/programs/enroll/>.
2. Un Mac avec Xcode (ou un service de build en ligne comme Codemagic ou Ionic Appflow).
3. Dans Xcode : choisir l'équipe (Signing & Capabilities), puis Archive et envoi vers App Store Connect.
4. Dans App Store Connect : fiche (captures iPhone 6,9 pouces), politique de confidentialité, « App Privacy »,
   un compte de test pour la revue (numéro et code), puis TestFlight et soumission.

Apple refuse parfois les applications qui ne font qu'afficher un site (règle 4.2). Les arguments de Zedeka :
commande et suivi en direct, notifications de suivi de commande, position, ouverture de WhatsApp.
