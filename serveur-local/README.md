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
| `backend/src/box/node.ts` | Démarre l'API sur Node.js avec SQLite sur le disque | Fait (étape 0) |
| `backend/src/box/migrate.ts` | Applique au démarrage les migrations SQL manquantes (les mêmes que D1) | Fait |
| `backend/src/box/diskStore.ts` | Photos et logos sur le disque à la place de R2 | Fait |
| `backend/src/sync/scope.ts` | Tables gardées en local et qui a le dernier mot sur chacune | Fait |
| `backend/src/sync/hlc.ts` | Horloge logique hybride (ordre fiable même si l'heure de la caisse est fausse) | Fait, testé |
| `backend/src/sync/merge.ts` | Règles de fusion après une coupure | Fait, testé |
| `backend/src/sync/protocol.ts` | Format des échanges serveur local ↔ cloud | Fait (types) |
| Journal d'envoi local, journal du cloud, routes `/api/box/*` | Synchronisation réelle | Phase 2 |
| Temps réel local, impression, site servi en local, installateur | Serveur local utilisable en salle | Phase 1 |

Essai en local :

```bash
cd backend
npm install
ZEDEKA_BOX_DATA=./box-data PORT=8787 npx tsx src/box/node.ts
curl http://localhost:8787/api/health      # {"ok":true}
```

## Synchronisation

### Qui a le dernier mot (`backend/src/sync/scope.ts`)

- **CLOUD** : réglé par l'équipe Zedeka (commission, abonnement, modules allumés, relevés et versements). Le serveur
  local le reçoit, ne le modifie jamais.
- **SHARED** : modifiable des deux côtés (carte, prix, horaires, tables, équipe). La modification la plus récente
  gagne, ligne par ligne, selon l'horloge HLC.
- **LOCAL** : né dans le restaurant (appels de table, réservations notées sur place, avis de la tablette). Le serveur
  local est la référence ; le cloud garde la copie pour les rapports et la sauvegarde.
- **ORDER** : les commandes. Leur statut avance par événements fusionnés par `mergeOrderStatus` : une commande ne
  recule jamais ; une annulation gagne tant que le repas n'est pas parti, sinon elle est signalée au gérant.

### Mécanisme

1. **Côté serveur local** : des déclencheurs SQLite sur les tables synchronisées écrivent chaque modification dans
   un journal d'envoi (`box_outbox` : table, ligne, opération, HLC). Aucune route de l'API n'est à réécrire.
2. **Côté cloud** : un journal `sync_log` (numéro croissant, restaurant, table, ligne, HLC), rempli de la même façon
   par des déclencheurs D1. Migration additive.
3. **Push** (`POST /api/box/push`) : le serveur local envoie son journal par lots de 200. Chaque changement a un
   identifiant unique : un lot renvoyé après une coupure ne crée pas de doublon (comme `clientKey` aujourd'hui).
4. **Pull** (`GET /api/box/pull?since=<curseur>`) : le serveur local reçoit les changements du cloud pour son
   restaurant (commandes en ligne, modifications de l'admin).
5. **Temps réel** : quand Internet est là, le serveur local garde une connexion WebSocket ouverte vers le cloud ; une
   commande de livraison arrive en cuisine en quelques secondes. Sans réponse du serveur local pendant quelques
   minutes, le cloud met le restaurant en pause pour la livraison (aucune commande perdue).
6. **Version du schéma** : chaque lot porte la dernière migration du serveur local. Si elle diffère de celle du
   cloud, la synchronisation attend la mise à jour automatique du serveur local.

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
- Le serveur local n'écoute que sur le réseau du restaurant. Disque chiffré (BitLocker ou LUKS) conseillé contre le vol.

## Données et sauvegardes

- Le serveur local garde **toutes** les données du restaurant, en permanence.
- Sauvegarde automatique chaque nuit (copie de la base SQLite) sur une clé USB et, quand Internet est là, dans R2.
- Remplacement du serveur : appairer le nouveau, il télécharge tout depuis le cloud.

## Matériel : deux versions, selon ce que le restaurant a

Le même serveur (même code, même base, même synchronisation) s'installe sur l'un ou l'autre. Les autres appareils
ne voient pas la différence.

| | Ordinateur (PC, mini PC) | Caisse POS Android |
| --- | --- | --- |
| Logiciel | Installateur « Zedeka Serveur » pour Windows 10/11 (Linux possible), service lancé au démarrage | Appli Android « Zedeka Serveur » (APK), Node.js embarqué ([nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile)), service au premier plan |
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
