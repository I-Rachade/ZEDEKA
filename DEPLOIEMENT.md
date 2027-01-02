# Mettre Zedeka en ligne sur Cloudflare

Zedeka tourne sur le même compte Cloudflare que poinderecharge, mais avec sa propre base et son propre
stockage : les deux bases et les deux fichiers clients restent séparés.

| Élément | Nom | Rôle |
| --- | --- | --- |
| Site | Worker `zedeka-web` (`frontend/`) | Next.js via OpenNext, sur `zedeka.poinderecharge.com` |
| API | Worker `zedeka-api` (`backend/`) | Express sur Workers ; pas d'adresse publique |
| Base | D1 `zedeka-db` | Données Zedeka (part de zéro, rien à reprendre) |
| Fichiers | R2 `zedeka-media` | Logos et pièces des candidatures partenaires |

Le site reçoit toutes les visites. Il passe `/api/*` à l'API par une liaison de service (`API` dans
`frontend/wrangler.jsonc`) : l'API n'est joignable que par le site.

Rien de ce qui suit ne touche à poinderecharge. Le compte a déjà Workers Paid, R2 Paid et Zero Trust
(offre gratuite, suffisante pour Access) : aucun abonnement à ajouter.

## 1. Créer la base et l'espace de fichiers

```bash
cd backend
npm install
npx wrangler login
npx wrangler d1 create zedeka-db        # noter le database_id affiché
npx wrangler r2 bucket create zedeka-media
```

Reporter le `database_id` dans `backend/wrangler.jsonc` (déjà fait pour `zedeka-db`), puis créer les tables :

```bash
npm run db:migrate                       # applique toutes les migrations en attente (migrations/*.sql) sur la base en ligne
```

## 2. Secrets de l'API

Dans le tableau de bord (Workers & Pages > zedeka-api > Settings > Variables and Secrets) ou avec
`npx wrangler secret put <NOM>` :

| Nom | Valeur |
| --- | --- |
| `ADMIN_PASSWORD` | Mot de passe maître de l'admin, fermé par `ADMIN_MASTER_LOGIN=off` (wrangler.jsonc) depuis le 31 déc. 2026 : chacun se connecte avec son compte. Facultatif tant qu'il reste fermé. |
| `ADMIN_SECRET` | Longue chaîne aléatoire (`openssl rand -base64 48`) |
| `ZEDEKA_WHATSAPP` | Numéro WhatsApp de Zedeka, format international sans + |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | `npx web-push generate-vapid-keys` |
| `VAPID_CONTACT` | `mailto:rachadeissaka@gmail.com` |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | Voir l'étape 4 |
| `ADMIN_ACCESS_REQUIRED` | `1` |
| `ADMIN_EMAILS` | `rachadeissaka@gmail.com` |
| `DIDIT_API_KEY` | Clé API Didit (console Didit > API & Webhooks) : envoi des codes de connexion par SMS |
| `EMAIL_FROM` | Expéditeur des codes « PIN oublié » (clients, livreurs) et « mot de passe oublié » (restaurants, équipe admin) par e-mail, ex. `Zedeka <noreply@zedeka.poinderecharge.com>`. Le domaine (ici `zedeka.poinderecharge.com`) doit être activé dans Cloudflare (Compute & AI > Email Service > Email Sending > Onboard Domain). Facultatif : sans lui, PIN oublié par SMS seulement, et les restaurants doivent écrire à Zedeka sur WhatsApp pour un mot de passe oublié |
| `FCM_SERVICE_ACCOUNT` | JSON du compte de service Firebase : alertes des applications Android et iOS (voir `mobile/README.md`) |
| `ROUTING_URL` | Facultatif. Autre serveur d'itinéraires compatible OSRM, prioritaire sur le nôtre (voir « Serveur d'itinéraires » plus bas). Sans lui : notre serveur OSRM dans Cloudflare Containers |
| `GITHUB_DISPATCH_TOKEN` | Facultatif. Jeton GitHub à grain fin (github.com > Settings > Developer settings > Fine-grained tokens), dépôt ZEDEKA seulement, droit « Actions : Read and write ». L'API lance à 5 h 30 le workflow « Bilan quotidien », dont le rapport est ainsi prêt pour le bilan de 6 h (GitHub lance le sien avec des heures de retard). Sans lui, le bilan de 6 h lit le rapport de la veille |
| `FEDAPAY_SECRET_KEY` | Facultatif. Paiement mobile money (Mixx by Yas, Flooz) par FedaPay : clé secrète du compte (`sk_sandbox_…` pour les essais, `sk_live_…` pour l'argent réel). Voir « Paiement mobile money » plus bas |
| `FEDAPAY_WEBHOOK_SECRET` | Clé du webhook FedaPay (Workbench > Webhooks), pour vérifier les notifications de paiement |
| `FEDAPAY_ENV` | `live` pour l'argent réel. Absent : mode test (sandbox) |

Ne pas définir `OTP_DEV_CODES` en production. Sans `DIDIT_API_KEY`, la connexion des clients et des livreurs
est indisponible (la commande sans compte reste possible).

## 3. Déployer

L'API d'abord (le site s'y relie), puis le site :

`npm run deploy` dans `backend/` applique d'abord les migrations en attente sur la base en ligne
(dont `0002_donnees_de_base.sql` : types de colis et zones de départ, modifiables ensuite dans l'admin).

```bash
cd backend && npm run deploy
cd ../frontend && npm install && npm run deploy
```

`npm run deploy` dans `backend/` met aussi en ligne le Worker MDM (`mdm/`, script `deploy:mdm`).

**Depuis GitHub, sans ordinateur** : onglet Actions > « Déployer sur Cloudflare » > Run workflow
(`.github/workflows/deploy.yml` : tests de l'API, puis API + MDM, puis site). Il faut une fois les secrets du dépôt
`CLOUDFLARE_ACCOUNT_ID` et `CLOUDFLARE_API_TOKEN` (jeton créé dans My Profile > API Tokens). Droits exacts du jeton
**à confirmer** : au minimum Workers Scripts (Edit) et D1 (Edit) ; le déploiement touche aussi R2 (`zedeka-media`),
le conteneur OSRM (Cloudflare Containers), les Durable Objects et les domaines personnalisés de `zedeka-web` et du
MDM, qui peuvent demander Workers R2 Storage, Containers, Workers Routes et Zone DNS (Edit) sur poinderecharge.com.

**Contrôles avant merge** : chaque PR lance « API (types et tests) » (`.github/workflows/backend.yml`) et
« Construction du site » (`site.yml`, si `frontend/` change). Pour qu'un merge sur la branche de production soit
impossible tant qu'ils ne sont pas verts (étape humaine, une fois) : GitHub > Settings > Branches (ou Rules >
Rulesets) > règle sur `claude/project-thread-bkj77u` > « Require status checks to pass before merging » >
ajouter « API (types et tests) » (et « Construction du site » ; ce dernier ne tourne que si `frontend/` change :
ne l'exiger que si toutes les PR passent par lui, sinon la PR reste bloquée en attente).

`frontend/wrangler.jsonc` déclare `zedeka.poinderecharge.com` comme domaine personnalisé : Cloudflare crée
l'enregistrement DNS et le certificat dans la zone poinderecharge.com au premier déploiement.

Les tâches planifiées (relances des restaurants, propositions de course expirées, livreurs inactifs) tournent
chaque minute via le cron de `backend/wrangler.jsonc`.

## 4. Protéger l'admin (Cloudflare Access, double authentification)

Même protection que le back-office poinderecharge :

1. Zero Trust > Access > Applications > Add an application > Self-hosted.
2. Nom « Zedeka admin », domaines : `zedeka.poinderecharge.com/admin` et `zedeka.poinderecharge.com/api/admin`.
3. Règle : Allow, Emails = `rachadeissaka@gmail.com`. Exiger la double authentification (Authentication >
   méthode avec second facteur, comme pour poinderecharge).
4. Copier l'« Application Audience (AUD) Tag » dans `ACCESS_AUD`, et l'adresse de l'équipe
   (`https://<équipe>.cloudflareaccess.com`) dans `ACCESS_TEAM_DOMAIN`.

Avec `ADMIN_ACCESS_REQUIRED=1`, l'API vérifie elle-même la signature du jeton Access à chaque requête admin
(`backend/src/access.ts`) et refuse toute adresse absente de `ADMIN_EMAILS` qui n'est pas non plus celle d'un
membre actif de l'équipe (admin > Équipe). Un réglage manquant ferme l'admin au lieu de l'ouvrir. Le mot de passe
reste demandé en plus.

**Ajouter un membre de l'équipe** (dispatcheur ou directeur) :

1. Admin > Équipe : nom, adresse e-mail, mot de passe et rôle.
2. Zero Trust > Access > Applications > « Zedeka admin » > règle Allow : ajouter la même adresse à la liste
   Emails. Sans cela, Cloudflare Access arrête la personne avant l'admin.
3. Le membre se connecte à Access avec son adresse, puis à l'admin avec la même adresse et son mot de passe
   (l'API refuse un compte qui n'est pas celui de l'adresse vérifiée par Access).

`ADMIN_EMAILS` n'a pas besoin de changer : les membres actifs passent en plus de cette liste.

## 5. Vérifier

- `https://zedeka.poinderecharge.com/api/health` répond `{"ok":true}`.
- `/admin` demande d'abord la connexion Access, puis le mot de passe.
- Créer le restaurant d'essai dans l'admin, puis un livreur d'essai.

## 6. Zedeka Beta (tester avant la mise en ligne)

Zedeka Beta est une copie complète et séparée de Zedeka. Chaque changement y passe avant la production.

| Élément | Production | Beta |
| --- | --- | --- |
| Site | `zedeka-web`, `zedeka.poinderecharge.com` | `zedeka-web-beta`, `beta.zedeka.poinderecharge.com` |
| API | `zedeka-api` | `zedeka-api-beta` |
| Base | D1 `zedeka-db` | D1 `zedeka-db-beta` (créée le 2 janv. 2027, aucune donnée réelle) |
| Fichiers | R2 `zedeka-media` | R2 `zedeka-media-beta` (créé le 2 janv. 2027) |
| Codes de connexion | SMS / WhatsApp (Didit) | Affichés à l'écran (`OTP_DEV_CODES=true`) |
| Itinéraires | Notre OSRM (Cloudflare Containers) | Serveur public de secours (pas de conteneur) |
| Parc mobile (MDM) | Relié | Non relié : un test ne touche jamais un vrai téléphone |
| Paiement | FedaPay live | FedaPay sandbox seulement (facultatif) |

Les réglages sont dans `env.beta` de `backend/wrangler.jsonc` et `frontend/wrangler.jsonc`. Mise en ligne :
`npm run deploy:beta` dans `backend/` (migrations de la base beta, puis Worker), puis dans `frontend/`.

**Mise en place (étapes humaines, une fois)**

1. Workers & Pages > Create > Import a repository > dépôt ZEDEKA, deux fois :
   - Worker `zedeka-api-beta` : dossier `backend`, commande de déploiement `npm run deploy:beta`, branche de production `beta`.
   - Worker `zedeka-web-beta` : dossier `frontend`, commande de déploiement `npm run deploy:beta`, branche de production `beta`.
   L'API d'abord (le site s'y relie). Si le jeton de Workers Builds refuse les migrations D1, mettre
   `npx wrangler deploy --env beta` comme commande : Claude applique alors les migrations de la base beta lui-même.
2. Secrets de `zedeka-api-beta` (Settings > Variables and Secrets) : `ADMIN_SECRET` (longue chaîne aléatoire,
   différente de la production) et `ADMIN_PASSWORD` (mot de passe maître de la beta). Facultatif :
   `FEDAPAY_SECRET_KEY` en `sk_sandbox_…` seulement. Ne jamais copier les secrets de production.
3. Zero Trust > Access > Applications > Self-hosted « Zedeka Beta », domaine `beta.zedeka.poinderecharge.com`
   (tout le domaine), règle Allow avec les adresses de l'équipe. Personne d'autre ne voit la beta.

**Parcours d'un changement**

1. PR ouverte, contrôles verts (API, site, migrations compatibles bleu).
2. Claude pousse la branche de la PR sur `beta` : Cloudflare met la beta à jour tout seul.
3. Test sur `https://beta.zedeka.poinderecharge.com` (tests de bout en bout et vérification à la main).
   `https://beta.zedeka.poinderecharge.com/api/health` répond `"env":"beta"`.
4. Si c'est bon et que Rachade dit « ok » : merge, mise en ligne en production comme avant.

La branche `beta` n'est jamais mergée : elle est remplacée à chaque test.

## 7. Retour arrière et blue-green

Plan complet : document « Plan blue-green Zedeka ». Pendant une mise en ligne, l'ancienne version (bleu) et la
nouvelle (vert) utilisent la **même base D1**. D'où trois règles.

**Migrations : ajouter d'abord, nettoyer plus tard**

- Permis : nouvelle table, nouvelle colonne nullable ou avec `DEFAULT`, nouvel index.
- Refusé par le contrôle « Migrations compatibles bleu » (`.github/workflows/migrations.yml`,
  `npm run check:migrations`) : `DROP`, `RENAME`, `DELETE FROM`, `UPDATE … SET`, `NOT NULL` sans défaut,
  migration déjà publiée modifiée.
- Un nettoyage (suppression d'une ancienne colonne) vient une release plus tard, avec l'accord de Rachade, et porte
  la ligne `-- blue-green: valide par Rachade`.

**Savoir quelle version répond**

`/api/health` renvoie `{"ok":true,"env":"production","version":{"id":…,"tag":…,"timestamp":…}}`.

**Retour arrière en 1 minute**

| Problème | Action | Données perdues |
| --- | --- | --- |
| Bug dans le site | Workers & Pages > `zedeka-web` > Deployments > version précédente > Rollback (ou `npx wrangler rollback` dans `frontend/`) | Aucune |
| Bug dans l'API | Même chose sur `zedeka-api`, puis sur `zedeka-web` si le site a changé aussi | Aucune |
| Migration additive en trop | Retour du code seulement. La colonne en trop ne gêne pas | Aucune |
| Base abîmée (dernier recours, accord de Rachade) | `npx wrangler d1 time-travel restore zedeka-db --bookmark=<signet>` | Tout ce qui a été écrit après le signet |

Le signet est le point de retour de la base. `npm run db:migrate` et `npm run deploy` l'affichent avant chaque
migration (`npm run db:signet`, ou `npx wrangler d1 time-travel info zedeka-db`). Time Travel remonte jusqu'à
30 jours (Workers Paid). Une version d'avant un changement de classe Durable Object (`migrations` de
`wrangler.jsonc`) ne peut pas être remise : ces PR partent seules, en heure creuse, avec l'accord de Rachade.

## En local

```bash
cd backend
cp .dev.vars.example .dev.vars
npm install
npm run db:migrate:local
npm run db:seed              # données de démonstration, base locale seulement
npm run dev                  # http://localhost:8787

cd ../frontend               # autre terminal
npm install
npm run dev                  # http://localhost:3000 ; /api/* part vers localhost:8787
npm run preview              # ou : le site tel qu'il tournera sur Cloudflare, relié à l'API locale
```

## Limites connues

- **Pas de transactions sur D1.** Les opérations qui en avaient besoin (validation d'un partenaire, relevés
  d'espèces et reversements) réservent d'abord les lignes par une mise à jour conditionnelle : un double clic
  ne crée pas de doublon, mais une panne au milieu peut laisser une étape à refaire à la main.
- **Cron à la minute.** Une course proposée à un livreur expire au bout de 60 secondes, mais n'est remise
  « à affecter » qu'au passage suivant du cron (jusqu'à 2 minutes au total).
- **SMS.** Les codes sont envoyés et vérifiés par Didit (code à 6 chiffres, valable 5 minutes, 3 essais).
  Chaque envoi est facturé sur le compte Didit : sans crédit, la demande de code répond « L'envoi du code a échoué ».


## Sauvegardes de la base

Chaque dimanche à 2 h 40 (heure de Lomé), le cron écrit toute la base D1 en SQL dans le stockage `zedeka-media`,
dossier `sauvegardes/` (`zedeka-AAAA-MM-JJ-<suffixe aléatoire>.sql`). Les 8 dernières sont gardées (code : `backend/src/backup.ts`).
En cas d'échec, l'écran technique montre l'erreur « sauvegarde de la base ». Ces fichiers contiennent des données
personnelles : ne pas les copier ailleurs ni les partager. Le stockage ne doit jamais avoir d'accès public
(domaine r2.dev ou domaine personnalisé) : l'application sert elle-même les photos par `/api/media`.

En plus, Cloudflare garde l'historique récent de D1 (Time Travel) : `npx wrangler d1 time-travel info zedeka-db`.

### Restaurer une sauvegarde

Jamais dans la base en ligne. Toujours dans une base neuve, puis vérifier avant de décider quoi que ce soit.

```bash
npx wrangler r2 object get zedeka-media/sauvegardes/zedeka-AAAA-MM-JJ-<suffixe>.sql --remote --file sauvegarde.sql
npx wrangler d1 create zedeka-essai-restauration
npx wrangler d1 execute zedeka-essai-restauration --remote --file sauvegarde.sql
npx wrangler d1 execute zedeka-essai-restauration --remote --command "SELECT COUNT(*) FROM \"Order\""
```

Supprimer la base d'essai et le fichier local après la vérification.

## Fond de carte

Toutes les cartes du site utilisent notre carte du Togo : un fichier PMTiles (Protomaps, tiré d'OpenStreetMap)
rangé dans R2 (`zedeka-media/cartes/togo.pmtiles`). L'API en sert les tuiles (`/api/carte/{z}/{x}/{y}.mvt`,
`backend/src/mapTiles.ts`) et le site les garde une journée au point de présence.

- Le workflow « Carte du Togo » (`.github/workflows/carte.yml`) découpe le Togo dans le dernier export mondial de
  Protomaps et le publie dans la release GitHub `carte-togo`, le 2 de chaque mois ou à la demande. Aucun secret.
- Chaque heure (à la demie), l'API compare cette release au fichier de R2 et la recopie si elle a changé.
- Sans ce fichier dans R2, les cartes reviennent d'elles-mêmes aux tuiles d'OpenStreetMap.
- `NEXT_PUBLIC_MAP_TILES` (facultatif, au build du site) impose un autre fond d'images à la place.

## Serveur d'itinéraires (écran « Naviguer » des livreurs)

L'API lance son propre serveur d'itinéraires : OSRM avec le réseau routier du Togo (OpenStreetMap), dans
**Cloudflare Containers** (compris dans Workers Paid, facturé à l'usage). Rien à créer à la main :

- `backend/osrm/Dockerfile` télécharge la carte du Togo (Geofabrik) et prépare le réseau routier ; `wrangler deploy`
  construit l'image et la publie avec l'API, à chaque déploiement (la carte suit donc les corrections d'OpenStreetMap).
- `backend/src/osrm.ts` démarre le serveur à la première demande d'itinéraire et l'arrête après 30 min sans demande.
  Le premier itinéraire après une pause attend quelques secondes ; s'il ne répond pas, l'API passe par le serveur
  public de démonstration OSRM en secours.
- Taille « basic » (1/4 de vCPU, 1 Go de mémoire). Ordre de grandeur : quelques dollars par mois au-delà de
  l'usage compris dans Workers Paid, selon les heures où des livreurs naviguent.
- Le premier déploiement prend plusieurs minutes de plus (construction de l'image) ; état dans le tableau de bord,
  Workers & Pages > Containers, ou `npx wrangler containers list`.
- En local et dans les tests de bout en bout, les conteneurs sont désactivés (`dev.enable_containers`) : les
  itinéraires passent par le serveur public.
- La PR qui touche `backend/osrm` lance « Serveur d'itinéraires (OSRM) » : construction de l'image et trajet d'essai
  dans Lomé.

## Parc mobile (MDM)

Console de gestion des téléphones et tablettes de l'équipe (dossier `mdm/`, voir `mdm/README.md`) : Worker
`zedeka-mdm` sur `zedeka-mdm.poinderecharge.com`, avec sa propre base D1 `zedeka-mdm-db`.

- Mise en ligne : avec l'API. Le `npm run deploy` de `backend/` (lancé par l'intégration Git de Cloudflare déjà
  branchée sur ce dépôt) enchaîne `npm run deploy:mdm`, qui met aussi le parc mobile en ligne. Rien à configurer de plus.
- `npm run deploy` (`mdm/scripts/deploy.sh`) applique les migrations, déploie le Worker et, au premier passage, génère
  les secrets `JWT_SECRET`, `DATA_KEY`, `NETWORK_TOKEN`, `SSO_SECRET` et `MDM_SSO_SECRET` sur `zedeka-api`.
  Le workflow « Déployer le parc mobile » lance le même script si les secrets du dépôt existent (voie de secours).
- Ouverture : admin > Gestion > Parc mobile (directeur et administrateur adjoint), une fois l'API redéployée avec
  la route `/api/admin/mdm/session`.

## Paiement mobile money (Mixx by Yas, Flooz)

Les clients paient sur le compte marchand de Zedeka ; Zedeka reverse ensuite aux restaurants (relevés) et aux livreurs
indépendants depuis l'admin (Finances). Code : `backend/src/payments`. Fournisseur pour commencer : FedaPay ; l'API
directe de Yas pourra le remplacer sans changer le reste.

1. Créer le compte FedaPay et récupérer la clé secrète de test (`sk_sandbox_…`).
2. Dans FedaPay (Workbench > Webhooks), ajouter l'adresse `https://zedeka.poinderecharge.com/api/payments/webhook/fedapay`
   et copier sa clé.
3. Poser `FEDAPAY_SECRET_KEY` et `FEDAPAY_WEBHOOK_SECRET` sur `zedeka-api`.
4. Dans l'admin, Réglages : activer « mobile money ». Le client voit alors « Payer maintenant » sur le suivi de sa commande.
5. Essais en mode test, puis clés réelles et `FEDAPAY_ENV=live`.

Sans paiement confirmé 15 minutes après la commande, elle repasse en espèces à la livraison (le livreur encaisse).
Les noms des réseaux chez FedaPay (`togocel` pour Mixx, `moov_tg` pour Flooz) se changent avec `FEDAPAY_MODE_MIXX` et
`FEDAPAY_MODE_FLOOZ` si FedaPay les nomme autrement. Un remboursement se fait dans le tableau de bord FedaPay.

## Robot WhatsApp (Bird)

Le robot répond aux messages WhatsApp de livraison (src/whatsappBot.ts). Il prépare la demande et donne le prix de la
grille ; l'équipe confirme et crée la course au back-office.

1. Brancher le +228 78 27 87 44 dans Bird en « coexistence » (l'appli WhatsApp Business reste sur le téléphone) :
   https://bird.com/docs/guides/whatsapp/coexistence/connect
2. Bird > Platform tools > Webhooks > nouvel endpoint : `https://zedeka.poinderecharge.com/api/whatsapp/bird`,
   événements `whatsapp.received`, `whatsapp.accepted`, `whatsapp.sent`. Copier le secret `whsec_…` (montré une seule fois).
3. Bird > clé d'API avec l'envoi WhatsApp.
4. Sur `zedeka-api` (Cloudflare > Workers > Settings > Variables and secrets) :

| Nom | Valeur |
| --- | --- |
| `BIRD_WEBHOOK_SECRET` | secret `whsec_…` de l'étape 2 (secret) |
| `BIRD_API_KEY` | clé d'API Bird (secret) |
| `BIRD_WHATSAPP_FROM` | `+22878278744` |
| `BIRD_BOT` | `off` (défaut), `test` ou `on` |
| `BIRD_BOT_TEST_NUMBERS` | numéros d'essai, séparés par des virgules (mode `test`) |
| `BIRD_REGION` | facultatif : `us1` ou `eu1` (déduit de la clé sinon) |

5. Essai en `test` avec les numéros de l'équipe, puis `on` après le « OK » écrit de Rachade.
6. Commande de repas dans la conversation : backoffice > fiche du commerce > Modules en option > **Commande
   WhatsApp**, commerce par commerce, après son accord écrit (plats et photos montrés dans WhatsApp). La commande est
   créée par la route publique `POST /api/orders` du même Worker.

Coût : chaque message envoyé par le robot est un message « service » facturé par Bird (0,009 $ vers le Togo, prix
public du 11 déc. 2026) ; les messages reçus et ceux tapés dans l'appli sont gratuits.
