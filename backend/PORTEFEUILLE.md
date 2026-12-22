# Portefeuille Zedeka : spécification et sécurité

Version 2 du 22 décembre 2026. Décisions de Rachade (directeur) du même jour, après la note de SEMOA (CashPay).
Le code est coupé par défaut (`walletEnabled`, `walletSplitEnabled`) : rien n'est ouvert aux clients sans le « oui »
écrit du service Conformité de SEMOA et un test complet dans leur sandbox.

## 1. Le principe

1. Le **client** recharge son solde Zedeka par mobile money (CashPay de SEMOA ; FedaPay en attendant).
2. Il paie une commande avec son solde (ou en espèces, ou par Mixx/Flooz direct, au choix).
3. **Au moment du paiement**, la part du **restaurant** ou du **marchand** est créditée sur **son** solde Zedeka.
   Elle est visible tout de suite, mais **retirable seulement après la livraison**.
4. À la livraison, les gains du **livreur indépendant** sont crédités sur son solde.
5. Restaurants, marchands et livreurs retirent leur argent avec un bouton « Retirer », vers leur numéro mobile money
   (reversement SEMOA gratuit).
6. L'argent ne sort jamais de Zedeka autrement : aucun envoi entre clients, aucun retrait pour un client.

## 2. Décisions de la direction (22 décembre 2026)

| # | Question | Décision |
|---|---|---|
| 1 | Quand le restaurant ou le marchand touche sa part | Créditée au paiement, **retirable après la livraison** |
| 2 | Comment il retire | Bouton **« Retirer »** dans son appli |
| 3 | Calcul de sa part | **Montant payé − livraison − commission** (les codes promo, même de Zedeka, sont à sa charge ; une livraison offerte par Zedeka ne baisse pas sa part, décision du 22 déc. 2026) |
| 4 | Frais SEMOA (3,5 % par recharge) | **Payés par Zedeka** : le client reçoit tout ce qu'il a payé |
| 5 | Quels marchands | **Tous** : boutiques en ligne, ventes en live, et colis contre-remboursement |
| 6 | Livreurs | **Oui**, leurs gains vont sur un solde |
| 7 | Autres moyens de paiement | Espèces et Mixx/Flooz direct **restent possibles** |
| 8 | Plafonds de départ | Voir §11, acceptés |
| 9 | SEMOA | Le partage au moment de l'achat **n'ouvre qu'après le « oui » écrit de SEMOA** |
| 10 | Test | **Test complet dans la sandbox SEMOA** avec leurs identifiants de test avant l'ouverture (§17) |

## 3. Qui a un solde, et ce qu'il peut faire

| Titulaire | Crédits | Débits | Retrait vers mobile money |
|---|---|---|---|
| Client | recharge, remboursement, correction | paiement d'une commande | **jamais** |
| Restaurant | part d'une commande payée au solde | annulation de cette commande, retrait, correction | oui, sur la partie disponible |
| Marchand | part d'une vente (boutique, live, colis) | annulation, retrait, correction | oui, sur la partie disponible |
| Livreur indépendant | gains d'une course livrée | retrait, correction | oui, si ses espèces sont remises |

Les livreurs salariés n'ont pas de solde (ils ont un salaire).

Gains des indépendants : crédités à la livraison, pour les courses livrées depuis `walletSplitSince` (date posée à la
première ouverture du réglage). Les gains plus anciens restent payés comme avant. **Après l'ouverture, ne plus verser
de gains à la main** (Finances > versement livreur) pour ces courses : ce serait payer deux fois.

## 4. Données

### `Wallet` : un par titulaire

| Champ | Rôle |
|---|---|
| `ownerType`, `ownerId` | `CUSTOMER`, `RESTAURANT`, `MERCHANT` ou `DRIVER` et son id. Uniques ensemble : un seul solde par titulaire |
| `balance` | total en FCFA, entier. `CHECK (balance >= 0)` |
| `held` | partie **bloquée** jusqu'à la livraison. `CHECK (held >= 0 AND held <= balance)` |
| disponible | `balance − held`, la seule partie qu'on peut dépenser ou retirer |
| `frozenAt`, `frozenReason`, `frozenBy` | gel |

### `WalletEntry` : le journal, une ligne par mouvement

| Champ | Rôle |
|---|---|
| `kind` | voir tableau ci-dessous |
| `amount` | effet sur `balance` (positif = crédit, négatif = débit) |
| `heldDelta` | effet sur `held` |
| `key` | **unique**, clé d'idempotence |
| `orderId`, `topupId`, `payoutId` | lien vers l'origine |
| `note`, `createdBy` | motif et auteur, obligatoires pour une correction |
| `balanceAfter`, `heldAfter` | soldes juste après le mouvement, posés par la base |

| `kind` | Qui | `amount` | `heldDelta` | Clé |
|---|---|---|---|---|
| `TOPUP` | client | + montant confirmé | 0 | `TOPUP:<recharge>` |
| `PAYMENT` | client | − total de la commande | 0 | `PAY:<commande>` |
| `REFUND` | client | + montant remboursé | 0 | `REFUND:<commande>:<motif>` |
| `SALE` | restaurant, marchand | + part | + part (bloquée) | `SALE:<commande>` |
| `RELEASE` | restaurant, marchand | 0 | − part (débloquée à la livraison) | `RELEASE:<commande>` |
| `REVERSAL` | restaurant, marchand | − part | − part | `REVERSAL:<commande>:<motif>` |
| `EARNING` | livreur | + gains | 0 | `EARN:<commande>` |
| `PAYOUT` | restaurant, marchand, livreur | − montant | 0 | `PAYOUT:<retrait>` |
| `PAYOUT_BACK` | idem | + montant (retrait échoué) | 0 | `PAYOUT_BACK:<retrait>` |
| `ADJUST` | tous | ± montant | 0 | `ADJUST:<clé de l'écran>` |

### `WalletTopup` (recharge d'un client) et `WalletPayout` (retrait d'un pro)

Une ligne par demande au fournisseur : montant, numéro, réseau, référence du fournisseur, statut, motif d'échec.

## 5. Les règles de l'argent, garanties par la base elle-même

D1 n'a pas de transactions. Le code ne modifie donc **jamais** un solde directement : il écrit une ligne dans le
journal, et des déclencheurs SQLite appliquent la ligne **dans la même instruction**. Une instruction SQLite est
atomique : la ligne et le solde changent ensemble, ou rien ne change.

### 5.1 Avant chaque ligne, la base refuse si :

1. le solde n'existe pas (`WALLET_MISSING`) ;
2. le solde est gelé et le mouvement est une recharge, un paiement, une vente, des gains ou un retrait
   (`WALLET_FROZEN`). Restent possibles sur un solde gelé : remboursement, annulation, déblocage, retour de retrait
   et correction, pour pouvoir rendre ou reprendre l'argent ;
3. le **disponible** deviendrait négatif : `balance + amount < held + heldDelta` (`WALLET_INSUFFICIENT`). Un client ne
   paie pas au-delà de son solde ; un restaurant ne retire pas l'argent encore bloqué ;
4. la partie bloquée deviendrait négative (`WALLET_HELD`) ;
5. le type de mouvement ne correspond pas au titulaire, par exemple une recharge sur le solde d'un restaurant ou un
   retrait sur le solde d'un client (`WALLET_KIND`). **Le retrait d'un client est donc impossible même en cas de
   bogue dans le code.**

### 5.2 Après chaque ligne

`balance` et `held` sont mis à jour, puis `balanceAfter` et `heldAfter` sont notés sur la ligne.

### 5.3 Contraintes de dernier recours

`CHECK (balance >= 0)`, `CHECK (held >= 0)`, `CHECK (held <= balance)`, `CHECK (amount <> 0 OR heldDelta <> 0)`.
Même une écriture directe dans la base par erreur ne peut pas créer un solde négatif.

### 5.4 Journal en ajout seul

Des déclencheurs refusent toute modification ou suppression d'une ligne du journal (sauf l'écriture unique de
`balanceAfter` et `heldAfter` par la base). Une erreur se corrige par une nouvelle ligne, signée.

### 5.5 Jamais deux fois

Chaque mouvement a une clé unique (§4). Deux notifications du fournisseur, un double clic, un réseau qui coupe, deux
passages du cron : la seconde écriture est refusée par la base et l'API renvoie le mouvement déjà fait.

### 5.6 Paiements en rafale

Deux paiements lancés en même temps sur le même solde : le premier passe, le second voit le solde déjà débité et il
est refusé par la base. Testé avec la vraie migration (§16).

## 6. Recharge du client

1. Client connecté, solde actif. Montant entier entre le minimum et le maximum par recharge.
2. Refus si : solde après recharge au-dessus du plafond ; plafond du jour (nombre ou total) atteint ; une recharge déjà
   en attente.
3. Zedeka crée la recharge, puis demande le paiement au fournisseur. Le client valide sur son téléphone.
4. **Crédit seulement sur confirmation du fournisseur, relue chez lui.** Une notification (signature vérifiée) ne fait
   que déclencher la relecture : un faux message ne crédite rien.
5. Le montant crédité est **celui confirmé par le fournisseur**.
6. Sans validation en 15 minutes : recharge expirée, rien n'est crédité.
7. Les frais SEMOA (3,5 %) sont payés par Zedeka : ils apparaissent dans la comptabilité, pas chez le client.

## 7. Paiement d'une commande avec le solde

1. Client connecté ; la commande doit appartenir à **son compte** (pas seulement au téléphone qui a commandé).
2. **PIN à 4 chiffres demandé à chaque paiement**, même compteur que la connexion : 5 essais faux, 15 minutes de
   blocage.
3. Le solde paie **tout le total ou rien**.
4. Débit `PAY:<commande>`. La commande passe « payée ». Le livreur n'encaisse rien.
5. **Si le partage est ouvert** (`walletSplitEnabled`) : crédit bloqué `SALE:<commande>` sur le solde du restaurant ou
   du marchand, de sa part (§8). Sinon, la commande suit le relevé habituel.
6. Une commande partagée par le solde est **exclue des relevés** : le restaurant n'est jamais payé deux fois.

### Colis contre-remboursement

Le marchand indique le prix de l'article. Le destinataire reçoit un lien de paiement, se connecte et paie avec son
solde (même PIN). La part du marchand est créditée bloquée, débloquée à la remise. Le livreur n'encaisse plus rien
pour ce colis.

## 8. Part du restaurant ou du marchand

**Part = montant payé par le client − frais de livraison − commission Zedeka.**

Exemple : plats 5 000 F, livraison 1 000 F, commission 10 % (500 F), code promo de 1 000 F. Le client paie 5 000 F.
Part du restaurant : 5 000 − 1 000 − 500 = **3 500 F**. Les remises (même celles de Zedeka) sont à la charge du
restaurant ou du marchand (décision n° 3).

En pratique : part = total payé − livraison − frais en plus (colis) − commission, jamais plus que ce que le client a
réellement payé avec son solde (moins ce qui lui a été rendu), jamais négative. Si elle est nulle, rien n'est crédité.

**Livraison offerte par Zedeka** (Zedeka+, parrainage, points de fidélité) : c'est Zedeka qui la paie, elle ne baisse
pas la part du restaurant (décision du 22 décembre 2026). Exemple : plats 5 000 F, livraison 500 F offerte, commission
250 F. Le client paie 5 000 F ; part du restaurant : 5 000 + 500 − 500 − 250 = **4 750 F**. Les codes promo restent à la
charge du restaurant.

Une commande créditée ainsi porte `walletSplitAt` : elle sort des relevés des restaurants et des reversements de colis
(jamais payée deux fois). Ordre des écritures : la commande est d'abord marquée, puis le solde crédité ; le rattrapage
termine le crédit après une coupure. Solde du pro gelé : la part attend, la finance est prévenue.

## 9. Livraison, annulation, remboursement

| Événement | Client | Restaurant ou marchand | Livreur |
|---|---|---|---|
| Commande livrée | — | `RELEASE` : la part devient retirable | `EARNING` : ses gains |
| Commande annulée avant livraison | `REFUND` du montant payé | `REVERSAL` de la part bloquée | — |
| Plat manquant (commande modifiée) | `REFUND` du montant retiré | `REVERSAL` partiel | — |

Le cron passe chaque minute : il rattrape ce qui aurait été manqué (coupure entre deux écritures). Toutes ses
écritures ont une clé unique : le rattrapage ne double jamais un mouvement.

Un remboursement client va **toujours sur son solde**, jamais vers un numéro mobile money.

## 10. Retrait des restaurants, marchands et livreurs

1. Bouton « Retirer » dans l'appli. Montant ≤ disponible, au-dessus du minimum.
2. **PIN ou mot de passe du compte demandé** à chaque retrait.
3. Vers le **numéro de reversement enregistré** uniquement. Changer ce numéro est réservé au directeur (déjà en place)
   et bloque les retraits pendant 24 h, pour qu'un voleur de compte ne puisse pas vider le solde vers son numéro.
4. Débit `PAYOUT:<retrait>` **avant** l'envoi chez le fournisseur : l'argent ne peut pas être retiré deux fois pendant
   l'envoi.
5. Envoi refusé net par le fournisseur : `PAYOUT_BACK` recrédite. État inconnu (coupure) : rien n'est recrédité tant
   que le fournisseur n'a pas tranché (même règle que les versements actuels, audit du 15 décembre 2026).
6. Un retrait à la fois par titulaire, plafond par jour.
7. **Livreur** : retrait refusé tant qu'il a des espèces clients non remises à Zedeka.
8. Alerte FINANCE à la direction pour chaque retrait au-dessus d'un seuil.

## 11. Réglages (admin > Réglages, directeur)

| Réglage | Valeur de départ |
|---|---|
| `walletEnabled` (solde client, recharge, paiement ; table `WalletConfig`) | coupé |
| `walletSplitEnabled` (part des pros au paiement, retraits) | coupé, ouvert après le « oui » de SEMOA |
| Recharge minimum / maximum | 500 F / 50 000 F |
| Solde client maximum | 100 000 F |
| Recharges par jour | 5, et 100 000 F au total |
| Retrait minimum | 1 000 F |
| Retraits par jour et par titulaire | 3 |
| Correction manuelle maximum | 50 000 F |

Ces chiffres sont des garde-fous choisis par Zedeka, pas des règles SEMOA ou BCEAO.

## 12. Contrôles de l'équipe (admin, page « Portefeuilles »)

| Action | Qui | Garde-fous |
|---|---|---|
| Voir soldes, journal, recharges, retraits, totaux | directeur, adjoint, comptable | lecture seule |
| Correction (crédit ou débit) | **directeur seul** | motif (5 caractères au moins), clé d'idempotence, plafond, auteur, alerte |
| Geler | directeur, adjoint | motif obligatoire |
| Dégeler | **directeur seul** | motif ; refusé tant qu'un écart de calcul existe |
| Trancher un retrait à l'état inconnu | **directeur seul** | après contrôle sur le compte du fournisseur |

## 13. Contrôles automatiques

- **Chaque heure** : pour chaque solde, `balance` = somme des `amount` et `held` = somme des `heldDelta` du journal.
  Écart : solde **gelé** (« Écart de calcul ») et alerte FINANCE.
- **Chaque jour** : total des soldes (clients + pros) comparé à l'argent reçu (recharges confirmées) moins l'argent
  sorti (retraits envoyés) et la part gardée par Zedeka. Le résultat est montré dans la comptabilité.
- Parts encore bloquées sur une commande livrée ou annulée depuis plus d'une heure : rattrapées, puis alerte si
  elles restent.

## 14. Protection des routes

- Toutes les routes demandent un compte connecté (jeton signé, révocable) ; aucune ne prend un id de titulaire dans
  la requête : il vient toujours du jeton.
- Limites Cloudflare : « formulaires » pour recharge, paiement et retrait ; « consultation » pour la lecture.
- Corps validés (zod) : montants entiers, positifs, bornés ; réseau dans la liste.
- Messages d'erreur sans détail interne.
- Il n'existe **aucune** route d'envoi entre clients ni de retrait client.
- Identifiants SEMOA (clé API, secret des notifications) gardés en **secrets Cloudflare**, jamais dans le code ni
  dans le dépôt. Clés de test et clés réelles séparées (`SEMOA_ENV=sandbox` ou `live`).

## 15. Comptes supprimés

- Client : solde gelé « Compte supprimé », gardé pour la comptabilité ; le solde restant est listé dans l'admin
  (sort à faire valider par SEMOA).
- Restaurant, marchand, livreur : retraits encore possibles par la direction vers le dernier numéro de reversement,
  puis solde gelé.

## 16. Tests automatiques

- `src/wallet.sql.test.ts` : la vraie migration dans SQLite (module `node:sqlite`). Solde jamais négatif, argent
  bloqué non retirable, double clé refusée, journal non modifiable, gel, mauvais type de mouvement refusé, paiements
  en rafale.
- `src/wallet.test.ts` : recharge (plafonds, montant confirmé, notifications répétées), paiement avec PIN, part du
  restaurant, livraison, annulation, retrait, rapprochement.

## 17. Test dans la sandbox SEMOA (obligatoire avant l'ouverture)

Avec les identifiants de test que SEMOA fournira, posés en secrets (`SEMOA_ENV=sandbox`). Argent fictif.

| # | Scénario | Résultat attendu |
|---|---|---|
| 1 | Recharge de 500 F validée sur le téléphone de test | solde +500 F, une seule ligne `TOPUP` |
| 2 | Même notification envoyée 3 fois | solde toujours +500 F |
| 3 | Recharge refusée ou non validée en 15 min | rien n'est crédité |
| 4 | Fausse notification (mauvaise signature) | refusée, rien n'est crédité |
| 5 | Montant confirmé différent du montant demandé | crédit du montant confirmé |
| 6 | Paiement d'une commande avec le solde, bon PIN | commande payée, part bloquée chez le restaurant |
| 7 | Mauvais PIN 5 fois | blocage 15 min, rien n'est débité |
| 8 | Deux paiements en même temps sans solde suffisant pour les deux | un seul passe |
| 9 | Commande annulée | client remboursé sur son solde, part du restaurant reprise |
| 10 | Commande livrée | part du restaurant retirable, gains du livreur crédités |
| 11 | Retrait du restaurant vers le numéro de test | argent reçu, solde débité une fois |
| 12 | Retrait refusé par SEMOA | solde recrédité |
| 13 | Coupure pendant un retrait | état « inconnu », pas de second retrait possible |
| 14 | Rapprochement après tous les tests | aucun écart, totaux égaux au relevé SEMOA |

Le compte rendu du test (captures, montants, références SEMOA) est gardé dans `paiement/` des fichiers du projet.

## 18. Avant l'ouverture

1. « Oui » écrit du service Conformité de SEMOA sur ce schéma (partage au moment de l'achat compris).
2. Fournisseur CashPay branché (`src/payments/semoa.ts`). Il faut leur documentation API.
3. Test complet dans la sandbox SEMOA réussi (§17).
4. Conditions d'utilisation mises à jour (solde valable seulement sur Zedeka, non remboursable en argent).
5. Contrats des restaurants et marchands mis à jour (part, remises à leur charge, retrait).
6. Essai réel avec de petits montants par l'équipe, puis ouverture par Rachade.
