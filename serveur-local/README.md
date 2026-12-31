# Serveur local Zedeka (« Zedeka Box ») : un restaurant qui marche sans Internet

Objectif : un restaurant utilise tous ses modules (commandes, comptoir, tables et QR codes, borne, cuisine,
encaissement, réservations, carte, équipe, rapports du jour) même quand Internet est coupé. Ses données restent
toujours chez lui, sur un serveur local. Dès qu'Internet revient, tout se synchronise avec le cloud, et les
commandes en ligne (livraison, à emporter) arrivent comme aujourd'hui.

Le serveur local est un ordinateur du restaurant (mini PC, PC de caisse) ou une caisse POS Android, selon ce que le restaurant a.

## Vue d'ensemble

```
                 Cloud Zedeka (Cloudflare : API zedeka-api, base D1, fichiers R2)
                        ▲                                   ▲
                        │ synchronisation (push / pull)     │ appli client, livreurs, admin
                        │ dès qu'Internet répond            │ (inchangés)
 ┌──────────────────────┴───── Restaurant : réseau Wi-Fi local ─────────────────────────┐
 │                                                                                      │
 │   Zedeka Box (PC ou caisse)                                                          │
 │   ├─ API Zedeka (le même code que le cloud, src/app.ts) sur Node.js                  │
 │   ├─ base SQLite sur le disque (mêmes migrations que D1)                             │
 │   ├─ site restaurant, caisse, cuisine, borne servis en local                         │
 │   ├─ temps réel des écrans (WebSocket local)                                         │
 │   ├─ impression des tickets (imprimantes réseau ESC/POS)                             │
 │   └─ synchronisation + sauvegardes                                                   │
 │        ▲            ▲              ▲              ▲             ▲                    │
 │     Caisse     POS serveuses   Écran cuisine    Borne      Imprimantes               │
 │   (appli restaurant, adresse http://zedeka.local ou IP fixe du serveur local)        │
 └──────────────────────────────────────────────────────────────────────────────────────┘
```

Principe clé : **le serveur local fait tourner exactement la même API que le cloud**. L'API est en Express et
Prisma ; la base D1 est du SQLite. Sur le serveur local, Prisma utilise SQLite sur le disque
(`@prisma/adapter-better-sqlite3`, déjà utilisé par les tests) à la place de D1. Pas de deuxième application à
maintenir : chaque correction profite aux deux.

## Ce qui marche dans chaque situation

| Situation | Sur place (comptoir, tables, borne, cuisine, espèces) | Commandes en ligne (livraison) | Mobile money, SMS, notifications clients |
| --- | --- | --- | --- |
| Internet OK | Oui, via le serveur local | Oui, arrivent du cloud en quelques secondes | Oui |
| Internet coupé | **Oui, sans changement** | En pause automatique (le cloud ferme le restaurant à la livraison) | En attente, envoyés au retour d'Internet |
| Serveur local en panne, Internet OK | Mode secours : les appareils passent directement par le cloud | Oui | Oui |
| Tout coupé | Ticket papier, ressaisi ensuite | Non | Non |

## Code (dans ce dépôt)

| Fichier | Rôle | État |
| --- | --- | --- |
| `backend/src/box/node.ts` | Serveur local : API, temps réel, site, impression, sauvegardes, sur un seul port (8080) | Fait (phase 1) |
| `backend/src/box/localHub.ts` | Temps réel des écrans en local (WebSocket), à la place du Durable Object du cloud | Fait, testé |
| `backend/src/box/escpos.ts`, `printer.ts`, `kitchenPrint.ts` | Ticket cuisine automatique sur les imprimantes réseau (ESC/POS, port 9100) | Fait, testé |
| `backend/src/box/tls.ts` | Connexion sécurisée (https, port 8443) avec un certificat propre au serveur : le micro des appels et du talkie de l'équipe marche sans Internet. L'appli restaurant vérifie l'empreinte (`BoxWebViewClient`) | Fait, testé |
| `backend/src/box/backup.ts` | Sauvegarde de nuit (disque + clé USB), 14 dernières copies | Fait, testé |
| `backend/src/box/config.ts` | Réglages `box.json` (nom, imprimantes, sauvegarde) et secret propre au serveur | Fait, testé |
| `backend/src/box/migrate.ts`, `diskStore.ts` | Migrations au démarrage, photos sur le disque | Fait |
| `backend/src/sync/` | Périmètre, horloge HLC, règles de fusion, format des échanges | Fait (types et règles) |
| `frontend/next.config.ts` (`ZEDEKA_BOX=1`) | Site Zedeka autonome (Next.js « standalone ») servi par le serveur local | Fait |
| `mobile/restaurant/www/index.html` | Page de démarrage de l'appli : serveur local s'il répond, sinon Internet | Fait (nouvel APK requis) |
| `serveur-local/construire.mjs`, `paquet/` | Paquet à copier sur le PC ou le Mac, installateurs Windows et Mac, lancement au démarrage | Fait |
| `.github/workflows/serveur-local.yml` | Construit et essaie les paquets Windows et Mac, téléchargeables | Fait |
| Journal d'envoi, routes `/api/box/*`, appairage | Synchronisation réelle avec le cloud | Phase 2 |

### Essai sur un ordinateur de développement

```bash
cd backend && npm ci
ZEDEKA_BOX_DATA=./box-data PORT=8080 npx tsx src/box/node.ts      # API + temps réel
SEED_SQLITE=./box-data/zedeka.db npx tsx prisma/seed.ts           # restaurants de démonstration
cd ../frontend && npm ci && ZEDEKA_BOX=1 npx next build
cd .next/standalone && cp -r ../static .next/static && cp -r ../../public public
PORT=3000 HOSTNAME=127.0.0.1 API_ORIGIN=http://127.0.0.1:8080 node server.js
# http://localhost:8080/restaurant
```

### Paquet pour le restaurant

`node serveur-local/construire.mjs` (sur Windows pour un PC Windows, sur Mac pour un Mac) produit `serveur-local/dist/zedeka-serveur` :
`app/box.mjs` (serveur en un fichier), `app/migrations`, `app/node_modules` (Prisma et SQLite), `site/` (site
autonome), `demarrer.cmd` / `demarrer.sh`, `INSTALLER.cmd` + `installer-windows.ps1`, `INSTALLER.command` + `installer-mac.sh`, `LISEZMOI.txt`.
Le workflow « Serveur local (paquets Windows et Mac) » le construit sur chaque système, y ajoute Node.js portable,
le démarre pour vérifier qu'il répond et le publie (onglet Actions, artefacts `zedeka-serveur-windows` et
`zedeka-serveur-mac`, ce dernier en `.tar.gz` pour garder le droit d'exécution des scripts).

Installation sur le PC : copier le dossier, double-clic sur `INSTALLER.cmd` (il demande l'accès administrateur et
lance `installer-windows.ps1`), puis relier le serveur au commerce sur la page qui s'ouvre (code de l'équipe). Le serveur démarre avec le PC (tâche planifiée « Zedeka Serveur », relancée en cas d'arrêt), le
port 8080 est ouvert sur le réseau privé, les données vont dans `C:\ZedekaServeur\donnees`.

Installation sur un Mac (puce Apple M1 ou plus récente, macOS 13 ou plus récent) : double-clic sur
`zedeka-serveur-mac.tar.gz`, puis sur `INSTALLER.command` (le Terminal demande le mot de passe du Mac ; si macOS
refuse d'ouvrir le fichier : Réglages Système > Confidentialité et sécurité > « Ouvrir quand même »). `installer-mac.sh`
copie le programme dans `/Users/Shared/ZedekaServeur/programme`, lève le blocage des fichiers venus d'Internet,
crée le service `com.zedeka.serveur` (launchd, lancé au démarrage même sans session, relancé en cas d'arrêt,
exécuté sous l'utilisateur du Mac), autorise Node.js dans le pare-feu du Mac et coupe la veille sur secteur.
Données et journal dans `/Users/Shared/ZedekaServeur/donnees`. Pas de version pour les Mac Intel ni pour l'iPad :
iPadOS ne laisse pas une appli tourner en continu comme serveur (l'iPad reste un très bon appareil client).

### Tablette Android serveur (dans l'appli Restaurant, sans autre installation)

Pas d'ordinateur : une tablette ou une caisse Android devient le serveur du restaurant depuis l'appli Zedeka
Restaurant elle-même. **Mon compte > Serveur local > « Faire de cet appareil le serveur local »** : l'appli télécharge
une fois le programme du serveur (~27 Mo, Internet nécessaire comme pour le jumelage), le démarre, puis la page du
serveur (`/serveur-local`) permet de le relier au commerce. Ensuite, il tourne en continu (notification « Serveur
local actif »), repart tout seul au redémarrage de la tablette et après une mise à jour de l'appli. Les autres
appareils saisissent l'adresse affichée (ex. `192.168.1.20:8080`). Garder la tablette branchée ; le bouton
« Empêcher la mise en veille de l'appli » ouvre le réglage de batterie d'Android.

Code :
- `ServeurLocalService` (service en continu, type `specialUse`, processus `:serveur`, verrous de veille et de Wi-Fi)
  lance Node.js pour Android ([nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile) 18.20.4, `libnode.so`)
  par `src/main/cpp/serveurlocal.cpp`, avec le même `box.mjs` que sur PC. Le site Next.js tourne dans le même Node
  (`ZEDEKA_SITE_INPROCESS=1`, `node.ts`) : Android ne permet pas de lancer un second programme. Un seul Node par
  processus : à l'arrêt, le processus `:serveur` s'arrête et Android le relance.
- `ServeurLocalPlugin` (télécharge et décompresse le programme, active ou arrête le service) et la page de démarrage
  `www/index.html` (bloc « Cet appareil est le serveur local », visible seulement si l'APK contient le code natif).
- Code natif dans l'APK (règles de Google Play : pas de code natif téléchargé) : `serveur-local/android/preparer.sh`
  télécharge nodejs-mobile dans `app/libnode` et compile SQLite (better-sqlite3, même version que le serveur) avec le
  NDK dans `app/natif` (`sqlite.sh`, sans node-gyp). APK : arm64-v8a et armeabi-v7a (+ x86_64 pour l'émulateur de test),
  environ +30 Mo. Sans ces dossiers, l'appli se construit comme avant, sans le bloc serveur.
- Programme téléchargé : `node serveur-local/construire.mjs && node serveur-local/construire-android.mjs` (paquet PC
  allégé : sans code natif, sans vidéos ni tutoriels). nodejs-mobile est compilé sans ICU (pas d'`Intl`) :
  `android/sans-icu.mjs` remplace les classes Unicode `\p{…}` des fichiers du serveur par des plages de caractères et
  ajoute `app/sans-icu.cjs` (accents de `normalize("NFD")`), chargé avant `box.mjs`. Les nombres et dates mis en forme
  côté serveur sortent sans séparateurs français (`toLocaleString`) ; les pages, elles, sont mises en forme par le
  navigateur. publié après chaque fusion dans la version GitHub
  `serveur-android`, sous le nom `zedeka-serveur-android-sqlite-<version>.zip` (un par version de SQLite de l'appli).
- Workflow « Serveur local Android » : construit le programme et l'APK, puis essaie le serveur dans un émulateur
  Android 14 (`essai-emulateur.sh` : API, `/restaurant/connexion`, `/marchand/connexion`, `/serveur-local`).

### Brancher les appareils

- Appli Zedeka Restaurant : **Mon compte > Serveur local**, saisir ou scanner l'adresse (ex. `192.168.1.10:8080`).
  Au démarrage, l'appli essaie le serveur local 2,5 s, sinon elle passe par Internet. Demande un nouvel APK
  (la page de démarrage est dans l'appli).
- Appli Zedeka Marchand : **Plus > Serveur local**, même page de démarrage (`mobile/marchand/www/index.html`).
  Connexion avec le numéro et le code PIN, sans SMS.
- Navigateur d'un autre appareil (écran cuisine, PC de caisse) : `http://<adresse>/restaurant` ou `/marchand`.
- Android : Wi-Fi réglé sur « Rester connecté » même sans Internet (agent MDM).

## Synchronisation

### Qui a le dernier mot (`backend/src/sync/scope.ts`)

- **CLOUD** : réglé par l'équipe Zedeka (zones). Le serveur local le reçoit, ne le modifie jamais : un changement
  local est refusé et remplacé par la valeur du cloud. Dans la fiche du restaurant, les champs de l'équipe
  (commission, abonnement, modules allumés…) restent aussi au cloud.
- **SHARED** : modifiable des deux côtés (fiche du restaurant, carte, prix, variantes, suppléments, salles, tables,
  équipe). La modification la plus récente gagne, ligne par ligne : heure du changement sur le serveur local, corrigée
  du décalage de son horloge, comparée au dernier changement de la ligne dans le cloud.
- **LOCAL** : né dans le restaurant (appels de table, réservations, avis de la tablette, retouches de commande). Le
  serveur local est la référence ; le cloud garde la copie pour les rapports et la sauvegarde.
- **ORDER** : les commandes. Fusion par `mergeOrderRow` (`backend/src/sync/merge.ts`) : une commande ne recule
  jamais ; une annulation gagne tant que le repas n'est pas parti, sinon la commande reste servie ; un encaissement
  n'est jamais perdu. Les articles d'une commande suivent la règle SHARED.

### Mécanisme (phase 2, en place)

1. **Appairage** : dans l'admin, page **Serveurs locaux**, l'équipe choisit le commerce (restaurant, boutique ou
   marchand ; les tables des marchands arrivent avec la phase suivante) et crée un code de
   8 caractères valable 1 heure. Sur le PC ou la caisse, la page `http://localhost:8080/serveur-local` demande ce
   code : le serveur reçoit son jeton (gardé seulement haché dans le cloud) et télécharge toutes les données du
   restaurant (premier téléchargement, par pages de 500 lignes).
2. **Côté serveur local** : des déclencheurs SQLite sur les tables synchronisées notent chaque modification dans
   `box_outbox` (table, ligne, opération, heure). Aucune route de l'API n'est réécrite.
3. **Côté cloud** : le journal `SyncLog` (numéro croissant, restaurant, table, ligne, heure) est rempli par les
   déclencheurs de la migration 0141, seulement pour les restaurants qui ont un serveur local. Élagué après 30 jours ;
   un serveur resté éteint plus longtemps recharge tout.
4. **Envoi** (`POST /api/sync/push`) toutes les 5 s quand Internet répond, par lots de 100 lignes complètes. Chaque
   changement a un identifiant unique (`SyncReceipt`) : un lot renvoyé après une coupure ne crée pas de doublon. Un
   changement refusé revient avec la ligne du cloud, que le serveur local reprend.
5. **Réception** (`GET /api/sync/pull?since=<curseur>`) : les changements du cloud pour ce restaurant (modifications
   de l'admin, commandes en ligne). Ils sont appliqués dans une transaction, sans repartir vers le cloud. Une ligne
   modifiée sur place et pas encore envoyée n'est pas écrasée : elle part au prochain envoi et le cloud tranche.
6. **Retrait** : bouton **Retirer** de la page Serveurs locaux (serveur perdu ou remplacé). Ses envois sont refusés
   tout de suite ; il peut être relié à nouveau avec un nouveau code.
7. **À venir (phase 3)** : connexion temps réel vers le cloud pour que les commandes de livraison arrivent en cuisine
   en quelques secondes, et pause automatique de la livraison quand le serveur local ne répond plus.

### Identifiants et numéros

- Tous les identifiants sont des `cuid` : créés hors ligne sans risque de collision.
- Les codes de commande créés sur place auront un préfixe propre au serveur local (ex. `ZL-…`), différent des
  `ZD-…` du cloud.
- Les numéros d'appel du jour (borne, comptoir) et les numéros de ticket sont donnés par le serveur local.

## Sécurité

- **Appairage** : l'équipe crée le serveur local dans l'admin (fiche du restaurant) et obtient un code ou un QR code
  d'appairage. Le serveur local reçoit un jeton secret limité à **son** restaurant : les routes `/api/box/*` refusent
  toute donnée d'un autre restaurant.
- **Connexions hors ligne** : les empreintes de mot de passe de l'équipe du restaurant (jamais les mots de passe)
  sont copiées sur le serveur local ; gérant, manageuses et caissières se connectent même sans Internet.
- Le serveur local n'écoute que sur le réseau du restaurant. Disque chiffré (BitLocker, FileVault ou LUKS) conseillé contre le vol.

## Données et sauvegardes

- Le serveur local garde **toutes** les données du restaurant, en permanence.
- Sauvegarde automatique chaque nuit (copie de la base SQLite) sur une clé USB et, quand Internet est là, dans R2.
- Remplacement du serveur : appairer le nouveau, il télécharge tout depuis le cloud.

## Matériel : deux versions, selon ce que le restaurant a

Le même serveur (même code, même base, même synchronisation) s'installe sur l'un ou l'autre. Les autres appareils
ne voient pas la différence.

| | Ordinateur (PC, mini PC) | Caisse POS Android |
| --- | --- | --- |
| Logiciel | Installateur « Zedeka Serveur » pour Windows 10/11 ou Mac à puce Apple (Linux possible), service lancé au démarrage | Appli Android « Zedeka Serveur » (APK), Node.js embarqué ([nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile)), service au premier plan |
| Base | SQLite (`better-sqlite3`) | SQLite compilé pour Android ([better-sqlite3-nodejs-mobile](https://github.com/digidem/better-sqlite3-nodejs-mobile)) |
| Prisma | Comme le cloud | Mode [sans moteur Rust](https://www.prisma.io/docs/orm/v6/prisma-client/setup-and-configuration/no-rust-engine) (rien de natif à porter) |
| Caisse | Appli restaurant sur un autre appareil ou dans le navigateur du PC | Le même appareil est serveur et caisse |
| Courant | Onduleur | Batterie de la caisse |
| Sauvegarde | Clé USB + R2 | Carte SD ou clé USB-C + R2 |
| Mise à jour | Automatique | Nouvel APK (système « Nouvelle version » existant) |
| État | Démarre déjà (`backend/src/box/node.ts`) | À valider sur le modèle réel (phase 4) |

Dans les deux cas : un routeur Wi-Fi, idéalement avec une clé 4G de secours. Les POS des serveuses (Sunmi V3 en tête
du comparatif), l'écran cuisine et la borne ne sont que des clients du serveur local.

Le plan complet (phases, tests, risques, décisions) est dans le document du projet « Restaurant hors ligne ».
