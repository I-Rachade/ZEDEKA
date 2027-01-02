# Journal des versions

## Écran technique : vrais utilisateurs en ligne

- « Utilisateurs en ligne » comptait les connexions ouvertes : chaque onglet, et même une page de connexion sans compte. Il compte maintenant des personnes, une seule fois chacune.
- Livreurs, restaurants, marchands et équipe : comptes réellement connectés avec l'appli ouverte, plus les livreurs en service dont le téléphone est en veille. Les montres et les écrans muraux ne comptent pas.
- Clients : appareils sur le site ou l'appli client, avec ou sans compte. Les bornes de commande ne comptent plus.
- Une connexion coupée disparaît du compte après 90 secondes.
- Équipe : les rôles limités (RH, comptabilité, secrétariat, terrain, vidéo) et l'onglet Bureau de l'appli Équipe sont comptés.

## Écrans muraux : une appli kiosque « Zedeka Écran »

- Nouvelle appli Android `com.zedeka.ecran` (télé Android TV / Google TV, boîtier, tablette) : une seule appli pour l'écran du bureau, l'écran technique et les écrans à venir. Au premier lancement, on choisit l'écran ; l'appli le rouvre ensuite toute seule.
- La liste des écrans vient du site (`frontend/public/ecrans.json`) : ajouter un écran ne demande pas de nouvelle version de l'appli.
- Mode kiosque : plein écran, jamais de veille, son sans toucher l'écran, Retour bloqué, nouvel essai automatique sans réseau. Peut devenir l'appli d'accueil, ou propriétaire de l'appareil (une commande adb) pour un verrou complet.
- Menu caché protégé par un code de sortie (5 touches dans le coin en haut à gauche, ou 5 appuis sur Retour) : recharger, changer d'écran, changer le code, quitter le kiosque.

## Montres des serveurs : bouton Configuration

- Wear OS : dans les réglages du gérant (maintenir 5 s la ligne du haut, date et numéro de la montre), le bouton « Réveil au poignet » devient « Configuration » et ouvre directement tous les paramètres de la montre.

## Montres des serveurs : numérotées et attribuées par Zedeka

- Backoffice (directeur) : nouvelle page « Montres des serveurs ». Zedeka ajoute chaque montre avec un numéro unique (N° 1, 2, 3…), l'attribue à un restaurant, peut la passer à un autre restaurant, changer son numéro, tirer un code d'appairage ou la retirer. Le module Montres du restaurant s'allume avec la première montre.
- Appli restaurant : le gérant ne crée ni ne supprime plus de montre ; il attribue chaque montre à un serveur et voit « Montre N° 3 · Kossi ». Il peut toujours tirer un nouveau code.
- Montre (Wear OS et Apple Watch) : le haut de l'écran affiche le numéro de la montre au lieu du prénom du serveur ; le gérant maintient 5 s ce numéro pour les réglages. Les conversations et le talkie gardent le nom du serveur.
- Client (QR code de la table) : plus aucun nom de serveur. « Votre serveur arrive », « Appeler le serveur ».
- Montres déjà enregistrées : elles reçoivent un numéro (migration 0162, par ordre d'ajout) et continuent de marcher sans nouvel appairage.

## Montres des serveurs : réveil au poignet

- Wear OS : bouton « Réveil au poignet » dans les réglages du gérant (maintenir 5 s le prénom). Il ouvre les paramètres de la montre pour couper le réveil par inclinaison (réglage système, qu'une appli ne peut pas changer seule). Le kiosque est levé le temps du réglage et revient au retour dans Zedeka. Les appels de table allument toujours l'écran et font vibrer.

## Montres des serveurs : batterie à l'écran

- Wear OS : nouvel accueil sur un seul écran, sans défilement (design A de la maquette) : anneau de batterie autour du cadran, date, heure, %, état des appels et trois boutons ronds. « Autoriser en arrière-plan » passe dans les Réglages ; les réponses rapides restent dans « Tous les appels ».
- Wear OS et Apple Watch : le niveau de batterie de la montre est affiché en permanence en haut de l'écran des appels (🔋, ⚡ en charge), avec un rappel orange sous 20 %.
- Wear OS : après un redémarrage, une montre appairée en mode kiosque rouvre Zedeka Service toute seule. Nouveau bouton « Ouvrir Zedeka au démarrage » dans les réglages de la montre (Zedeka devient l'écran d'accueil) quand elle n'est pas propriétaire.
- Apple Watch : la montre envoie aussi sa batterie au serveur (comme Wear OS), le gérant la voit sur la page Montres des serveurs.

## Appli Restaurant et Marchand : modules natifs sur les pages du site

- Capacitor 8 n'ajoutait son pont (window.Capacitor, liste des modules) qu'à la page de départ locale. Les pages du site en ligne et du serveur local ne voyaient donc ni l'imprimante, ni la sonnerie, ni la version. Le pont est maintenant ajouté au début de chaque page (fenêtre principale, site Zedeka ou réseau local seulement).
- Notification d'appel touchée : plus de plantage (ces applis n'ont pas d'adresse de serveur fixe).

## 2.0.0 (en cours)

### APK 2.5.1 : appli Zedeka Équipe (31 décembre 2026)

- Nouveaux APK signés ([release v2.5.1](https://github.com/I-Rachade/ZEDEKA/releases/tag/v2.5.1)), avec la nouvelle appli **Zedeka Équipe** (`com.zedeka.equipe`) pour les livreurs salariés : courses, tableau « Qui fait quoi », messages de l'équipe et appels.
- Applis Équipe, Admin et Marchand branchées sur Firebase : alertes téléphone verrouillé.
- APK Équipe à télécharger sur le site : `/telecharger/zedeka-equipe.apk` (pas affiché sur la page Découvrir, appli interne).
- Les applis 2.5.0 proposent la mise à jour.

### APK 2.5.0 sur la page Découvrir (31 décembre 2026)

- Nouveaux APK signés ([release v2.5.0](https://github.com/I-Rachade/ZEDEKA/releases/tag/v2.5.0)). L'appli Restaurant peut être le serveur local du restaurant sur une tablette Android.
- Les applis 2.4.x proposent la mise à jour.

### Serveur local dans l'appli Restaurant Android (31 décembre 2026)

- Une tablette ou une caisse Android peut être le serveur local du restaurant, **sans autre installation** : Mon compte > Serveur local > « Faire de cet appareil le serveur local ». L'appli télécharge une fois le programme du serveur (environ 27 Mo), le démarre et le garde en marche (notification « Serveur local actif », redémarrage automatique).
- Les autres tablettes, caisses et écrans s'y connectent comme à un PC serveur, avec l'adresse affichée.
- L'APK Restaurant grossit d'environ 30 Mo (moteur Node.js et SQLite pour Android). Rien ne change pour les restaurants qui n'activent pas le serveur.
- Essayé à chaque changement dans un émulateur Android (workflow « Serveur local Android »).

### APK 2.4.1 sur la page Découvrir (30 décembre 2026)

- Nouveaux APK signés ([release v2.4.1](https://github.com/I-Rachade/ZEDEKA/releases/tag/v2.4.1)) : les applis Restaurant et Marchand passent leurs modules (imprimante, sonnerie, version) aux pages du site. La page Imprimantes demande maintenant la 2.4.1.

### APK 2.4.0 sur la page Découvrir (30 décembre 2026)

- Nouveaux APK signés client, livreur, restaurant et marchand ([release v2.4.0](https://github.com/I-Rachade/ZEDEKA/releases/tag/v2.4.0)), plus la borne dans la release. Ils s'installent par-dessus la 2.3.0.
- Les applis 2.3.0 proposent la mise à jour : appels entre équipiers et talkie (Restaurant), connexion https au serveur local pour le micro.
- La montre Wear OS reste hors de la page Découvrir (APK de test, brouillon de release « montre-test »).

### Serveur local sur un Mac

- Le serveur local s'installe aussi sur un **Mac à puce Apple** (M1 ou plus récent) : double-clic sur `INSTALLER.command`, puis le mot de passe du Mac. Il démarre avec le Mac, même sans session ouverte, et le Mac ne se met plus en veille sur secteur.
- Paquet `zedeka-serveur-mac` (onglet Actions), construit et essayé sur un vrai Mac à chaque changement. `LISEZMOI.txt` explique l'installation Mac.
- Pas de serveur local sur iPad (Apple ne laisse pas une appli tourner en continu comme serveur), mais l'iPad peut s'y connecter comme caisse ou écran.

### Mentions légales et ventes du mois pour le comptable (30 décembre 2026, plan 2027 phase 1, module B étape 1)

- Horaires et réglages : nouvelle carte « Mentions légales sur les tickets » (raison sociale, NIF, RCCM), réservée au gérant. Elles s'impriment sous le nom du commerce sur les bons de commande.
- Relevés : « Ventes du mois pour votre comptable », téléchargement CSV (une ligne par commande, séparateur « ; »).
- La facture certifiée de l'OTR n'est pas encore branchée : étape suivante, quand l'OTR ouvre la connexion.
- Migration 0150, additive : colonnes `legalName`, `nif`, `rccm` sur `Restaurant`.

### Dépenses du commerce et bénéfice du jour (30 décembre 2026, plan 2027 phase 1, module R)

- Nouvel écran « Dépenses et bénéfice » (gérant et manageuse) : le commerce note ses dépenses du jour (marché, gaz, salaires, loyer, transport, autre) et voit ventes nettes, dépenses et reste. Chiffres privés au commerce.
- Ventes nettes = plats vendus moins la commission Zedeka et les codes promo payés par le commerce (même calcul que le tableau de bord).
- Migration 0149, additive : table `ShopExpense`.

### Menu du jour et plats par horaire (30 décembre 2026, plan 2027 phase 1, module L)

- Fiche d'un plat : jours où il est servi, heures de service (heure de Lomé) et case « Plat du jour ».
- Carte du client : rubrique « Plat du jour » tout en haut les jours où il est servi ; un plat hors de ses jours ou heures est grisé (« Pas servi maintenant ») et l'API refuse la commande.
- Migration 0148, additive : 4 colonnes sur `MenuItem`.

### Clôture de caisse du soir (30 décembre 2026, plan 2027 phase 1, module K)

- Nouvel écran « Clôture de caisse » (menu « Plus » de la caisse, caissière comprise) : encaissé au comptoir du jour par personne, commandes du comptoir pas encore encaissées, fond de caisse et espèces comptées, écart affiché.
- La clôture s'enregistre une fois par jour (heure de Lomé) et s'imprime ; elle peut être mise à jour le même jour.
- Migration 0147, additive : table `CashClosing`.

### Kit « Commandez chez nous » (30 décembre 2026, plan 2027 phase 1, module F)

- Nouvel écran « Commandez chez nous » dans l'espace restaurant et boutique : lien à partager (copier, WhatsApp), affiche QR à imprimer, QR code à télécharger.
- Les commandes venues de l'affiche (`?via=qr`) ou du lien (`?via=lien`) sont marquées (`Order.via`) et comptées sur l'écran, sur 30 jours, avec les ventes directes.
- Migration 0146, additive : colonne `Order.via`.

### Avis clients après un repas sans livreur (plan 2027, module E)

- Un repas servi à table, à emporter ou au comptoir peut maintenant être noté : le suivi de la commande affiche « Notez votre repas » (note du restaurant obligatoire, commentaire facultatif) pendant 7 jours. Avant, seules les livraisons avec un livreur pouvaient recevoir un avis (0 avis reçu au 30 décembre 2026).
- Livraison : rien ne change, la note du livreur reste obligatoire, celle du restaurant facultative.
- Notification « livrée » d'un repas : « Notez votre repas en 1 clic. »
- Pas de migration (colonnes de notes déjà présentes).

### Indicateurs sans les essais de l'équipe (plan 2027, phase 1)

- Admin > Indicateurs : les commandes d'essai sont retirées des chiffres par défaut. Une commande est un essai si son motif d'annulation ou le nom du client commence par « test » ou « essai » (règle de l'équipe : essais avec le mot TEST). Rien n'est changé ni supprimé dans la base.
- Case « Compter les essais de l'équipe » pour les remettre, et ligne « N commande(s) d'essai retirée(s) ».
- Nouvelle tuile **Commerces qui vendent** (au moins une commande non annulée dans la période). L'ancienne tuile « Commerces actifs » devient **Commerces en ligne** (inscrits et actifs).
- Tuile « Terminées » : nombre de livraisons à domicile.
- Pas de migration.

### APK 2.3.0 sur la page Découvrir (30 décembre 2026)

- Nouveaux APK signés client, livreur, restaurant et marchand ([release v2.3.0](https://github.com/I-Rachade/ZEDEKA/releases/tag/v2.3.0)), plus la borne dans la release. Ils s'installent par-dessus la 2.2.0.
- Les applis 2.2.0 proposent la mise à jour : impression des tickets (Restaurant, Marchand, Borne).

### Imprimantes de tickets : Wi-Fi, Ethernet, Bluetooth et USB (Restaurant, Marchand, Borne)

- Nouvelle page **Imprimantes** (Restaurant : menu Compte ; Marchand : Plus ; Borne : écran de réglage de la borne). On ajoute une imprimante par appareil : **Wi-Fi ou Ethernet** (adresse IP, port 9100), **Bluetooth** (imprimante appairée au téléphone) ou **USB** (câble OTG). Papier 58 ou 80 mm, nombre d'exemplaires, bouton **Page de test**.
- **Restaurant** : « Bon de commande » et « Imprimer le bon » sortent sur l'imprimante de tickets, bouton **Ticket cuisine** pour réimprimer, et option **ticket cuisine automatique** à chaque commande acceptée (une tablette par restaurant, appli ouverte ; pas besoin si le serveur local imprime déjà).
- **Marchand** : le reçu de la caisse sort tout seul après chaque vente ; option d'ouverture du **tiroir-caisse** branché sur l'imprimante pour les ventes en espèces.
- **Borne** : chaque client repart avec un ticket (numéro d'appel, commande, montant à payer au comptoir).
- Tickets sans accents (imprimantes ESC/POS bon marché). Sans imprimante réglée, ou dans le navigateur d'un ordinateur, le bouton Imprimer garde l'impression habituelle.
- Demande une **nouvelle APK** Restaurant, Marchand et Borne (plugin natif `ZedekaPrinter`, permissions Bluetooth et USB). Pas de migration.

### Montres des serveurs (29 décembre 2026)

- **Nouveau module « Montres des serveurs »**, à activer par restaurant dans le backoffice (fiche du commerce, Modules en option).
- Espace restaurant, page **Montres des serveurs** (gérant et manageuse) : ajouter une montre, code à 6 chiffres à taper sur la montre (valable 15 min), attribuer la montre à un serveur et la changer à chaque service, nouveau code ou suppression (l'ancienne montre est déconnectée tout de suite).
- **Appli Zedeka Service pour montre Android (Wear OS)** : la montre vibre pour chaque appel ou demande des tables du serveur, même écran éteint, avec « J'arrive » puis « Fait » au poignet. Renforts pour un collègue qui ne répond pas. Marche avec le cloud ou le serveur local du restaurant.
- **Appli Zedeka Service pour Apple Watch** : mêmes écrans ; elle lit les appels quand elle est ouverte. Installation sur une vraie montre après l'ouverture du compte Apple Developer.
- API : `/api/montre` (jeton propre à chaque montre, appels du serveur attribué seulement), `/api/restaurant/watches`. Migration additive `0151_montres_serveurs.sql`.

### APK 2.2.0 sur la page Découvrir (29 décembre 2026)

- Nouveaux APK signés client, livreur, restaurant et marchand ([release v2.2.0](https://github.com/I-Rachade/ZEDEKA/releases/tag/v2.2.0)). Ils s'installent par-dessus la 2.1.0.
- Les applis 2.1.0 proposent la mise à jour.

### Applis et installation du serveur local (pilote)

- **Appli Zedeka Marchand** : comme l'appli Restaurant, elle passe par le serveur local de la boutique s'il répond, sinon par Internet. Réglage dans **Plus > Serveur local**. Nouvel APK.
- Carte « Serveur local » commune au compte du restaurant et à la page Plus du marchand.
- **Installation sur un PC Windows** : double-clic sur `INSTALLER.cmd`, qui demande lui-même l'accès administrateur. La page pour relier le serveur au commerce s'ouvre à la fin. Les accents s'affichent bien dans la fenêtre d'installation. `LISEZMOI.txt` couvre aussi les marchands.
- Le paquet Windows est essayé aussi sur la page de connexion des marchands.

### Recettes du stock de cuisine (étape 2, facultative)

- Nouvel onglet **Recettes** dans Stock cuisine (gérant et manageuse) : pour chaque plat, la quantité de chaque ingrédient pour une portion, saisie en grammes, centilitres ou pièces.
- **Chaque plat vendu retire ses ingrédients tout seul** (en ligne, à la caisse, à la borne, et hors ligne sur le serveur local). Une commande annulée les rend. Une vente n'est jamais bloquée par le stock de cuisine.
- **Coût de revient et marge** de chaque plat, au dernier prix d'achat des ingrédients.
- **Bilan** : colonne « Vendu (recettes) » (consommation théorique). L'écart d'inventaire compare alors ce qui devrait rester avec ce qui reste vraiment.
- Migration 0145 (additive : une table et ses déclencheurs).

### Marchands sur le serveur local

- Un marchand peut avoir son serveur local (PC ou caisse Android), comme un restaurant : **caisse et stock de la boutique marchent sans Internet**, et tout part au cloud au retour du réseau.
- **Connexion par code PIN sur place**, sans SMS ni Internet : le compte du marchand (avec son code PIN) arrive sur le serveur local.
- Ventes faites des deux côtés pendant une coupure (caisse sur place, téléphone en ligne) : **toutes comptent**, le stock de la boutique est juste des deux côtés. Deux tickets avec le même numéro : celui fait hors ligne prend le numéro suivant, aucun n'est perdu.
- Protégé : le numéro de versement, la vente en ligne et en live, la suspension et le stock de l'entrepôt Zedeka restent réglés par le cloud et l'équipe.
- Migration 0144 (additive : déclencheurs du journal seulement).

### Stock de cuisine (module à activer, étape 1)

- Nouvelle page **Stock cuisine** pour les restaurants : ingrédients comptés en kg, en litres ou à la pièce (huile, œufs, farine, spaghetti…), avec leur conditionnement d'achat (sac de 25 kg, plateau de 30 œufs, bidon de 5 L).
- On note les **achats** (montant payé, fournisseur), les **sorties vers la cuisine**, les **pertes** et l'**inventaire** (l'écart est gardé). Alertes « bientôt vide » et valeur du stock.
- **Bilan** (gérant et manageuse) : par ingrédient, acheté, parti en cuisine, perdu et écart d'inventaire, en quantité et en FCFA ; par jour, coût de la cuisine à côté des ventes.
- La caissière peut voir le stock et noter les mouvements (aussi pour le stock des articles vendus).
- Hors ligne : mêmes échanges de mouvements avec le serveur local que pour le stock des articles.
- Case **« Stock de cuisine »** dans la fiche du commerce (backoffice), éteinte par défaut. Migration 0143 (additive).

### Stock complet pour les restaurants, boutiques et marchands (en ligne et sur le serveur local)

- Restaurants et boutiques, nouvelle page **Stock** : entrée de marchandise avec le prix d'achat, perte (casse, périmé), inventaire (quantité comptée, écart gardé), seuil d'alerte, historique de chaque article, valeur du stock au prix d'achat. Même page sur le téléphone, la tablette, la caisse et l'ordinateur.
- Chaque variation du stock a son mouvement (ventes et annulations comprises) ; le serveur local et le cloud s'échangent ces mouvements, si bien qu'une vente faite sur place et une autre faite en ligne pendant une coupure comptent toutes les deux.
- Marchands, page **Mon stock** : boutons **Entrée** (avec prix d'achat), **Perte** et **Inventaire** ; valeur du stock au prix d'achat quand il est connu.
- **Module à activer** : « Stock des articles vendus » est une case de la fiche du commerce dans le backoffice, éteinte par défaut. Éteinte, la page Stock n'apparaît pas et le commerce la voit dans « Bientôt ».
- Migration 0142 (additive) : case du module `stockEnabled`, prix d'achat et seuil d'alerte des articles, table des mouvements `MenuStockMove`, prix d'achat des entrées des marchands.

### Restaurant hors ligne, phase 2 : synchronisation du serveur local avec le cloud

- Admin, nouvelle page **Serveurs locaux** : code d'une heure pour relier le serveur local d'un restaurant, état de chaque serveur (synchronisé ou sans Internet, changements en attente, horloge décalée), bouton **Retirer**.
- Serveur local, nouvelle page `/serveur-local` : relier le serveur avec le code, suivre la synchronisation, bouton **Synchroniser maintenant**. Lien depuis **Mon compte > Serveur local**.
- Premier téléchargement complet du restaurant, puis envoi et réception des changements toutes les 5 s quand Internet répond. Sans Internet, tout continue sur place ; l'envoi reprend seul au retour du réseau.
- Pas de doublon (lot renvoyé après une coupure), pas de recul d'une commande, encaissement jamais perdu ; la modification la plus récente gagne sur la carte et les tables ; les réglages de l'équipe Zedeka restent au cloud.
- Migration 0141 (additive) : tables `BoxDevice` (relié à un restaurant, une boutique ou un marchand), `SyncLog`, `SyncReceipt` et déclencheurs qui ne notent que les commerces équipés d'un serveur local.

### Restaurant hors ligne, phase 1 : serveur local utilisable en salle (rien ne change en production)

- Le serveur local sert tout le site Zedeka (espace restaurant, caisse, cuisine, borne, QR codes de table) sur un seul port, 8080, sans Internet.
- Temps réel des écrans en local : une nouvelle commande apparaît tout de suite sur les écrans ouverts, comme dans le cloud.
- Ticket cuisine automatique sur les imprimantes réseau du restaurant (réglées dans `box.json`) ; imprimante éteinte : le ticket repart dès qu'elle revient.
- Sauvegarde de la base chaque nuit à 3 h, sur l'ordinateur et sur une clé USB, 14 dernières copies gardées.
- Paquet pour le restaurant (`serveur-local/construire.mjs`) et installateur Windows : lancement au démarrage du PC, relance en cas d'arrêt, port ouvert sur le réseau privé. Construit et essayé sur Windows par un nouveau workflow.
- Appli Zedeka Restaurant : page de démarrage qui passe par le serveur local s'il répond, sinon par Internet ; réglage dans **Mon compte > Serveur local** (nouvel APK requis).
- Données de démonstration chargeables dans la base d'un serveur local (`SEED_SQLITE`).

### Restaurant hors ligne : architecture du serveur local (étape 0, rien ne change en production)

- Dossier `serveur-local/` : architecture du serveur local du restaurant (PC ou caisse), qui garde toutes ses données et marche sans Internet, puis se synchronise avec le cloud.
- `backend/src/box/` : l'API Zedeka démarre sur Node.js avec une base SQLite sur le disque (mêmes migrations que D1), photos sur le disque.
- `backend/src/sync/` : périmètre des tables gardées en local, horloge HLC et règles de fusion après une coupure (une commande ne recule jamais ; une annulation tardive est signalée), avec tests.

### Prévenir des nouvelles versions des applis Android (écrans validés par Rachade le 28 décembre 2026)

- Les applis ouvrent le site en ligne : le message marche tout de suite, aussi chez ceux qui ont une ancienne version (1.0.0 et plus), sans nouvel APK.
- Client : petit bandeau « Nouvelle version de l'appli » ; fermé, il revient 3 jours plus tard.
- Livreur, restaurant, marchand et admin : fenêtre « Mise à jour importante » à l'ouverture ; « Plus tard » la cache jusqu'à la prochaine ouverture.
- « Mettre à jour » montre les étapes. Version 2.x : télécharger puis installer par-dessus, on reste connecté. Version 1.x (autre signature) : télécharger, désinstaller l'ancienne, installer, se reconnecter.
- Le fichier se télécharge depuis la release GitHub (le navigateur du téléphone s'ouvre ; la vue de l'appli ne sait pas télécharger).
- Admin, Réglages > « Versions des applis » : nombre de téléphones à jour et en retard par appli, liste des personnes pas à jour avec « Prévenir sur WhatsApp », et message par appli (Important, Discret, Aucun ; directeur seul).
- Dernière version dans `frontend/src/lib/appRelease.ts` (`LATEST_APK`), à changer à chaque nouvelle release ; la page Découvrir la reprend.
- Base de données : tables `AppInstall` et `AppUpdateLevel` (migration 0140, ajout seul).

### Demande de table sans réponse : relance par étapes (écrans validés par Rachade le 28 décembre 2026)

- 0 min : seul le serveur de la table sonne (comme avant).
- 2 min sans « J'arrive » : ses collègues de la même zone sonnent (« Kossi ne répond pas »), puis tous les serveurs s'il n'y en a pas dans la zone. Ils voient la demande en « Renfort demandé » et peuvent répondre « J'y vais à sa place ». Le client lit « Kossi est occupé. Nous prévenons un autre serveur. »
- 4 min : alerte rouge et sonnerie chez le gérant, la manageuse et la caisse, et chez tous les serveurs. Le gérant et la manageuse peuvent « Envoyer un serveur » : il sonne seul, avec « Envoyé par… ».
- Seul serveur dans l'équipe : le gérant est prévenu dès 2 min.
- Un nouvel appui du client ne remet pas le compteur à zéro.
- Page Tables et QR codes, « Si personne ne répond » : délai des collègues (1, 2, 3, 5 min), délai du gérant (3, 4, 6 min ou jamais), même zone d'abord ou tous, ou relance coupée.
- Base de données : délais du restaurant et suivi de la relance sur l'appel (migration 0139, ajout seul).

### Appel entrant qui sonne, appli ou site fermés (demande de Rachade du 28 décembre 2026)

- Client, livreur, restaurant, admin et marchand : un appel dans l'appli sonne même quand l'appli ou le site est fermé.
- Applis Android 2.1.0 : la notification d'appel fait sonner la sonnerie du téléphone en boucle (volume de la sonnerie, vibration, visible écran verrouillé) jusqu'à ce qu'on réponde, pendant 45 s au plus. « Répondre » ou toucher la notification ouvre l'écran de l'appel. Si l'appelant raccroche, ou si un collègue décroche (équipe, restaurant), le téléphone arrête de sonner et garde une notification muette « Appel manqué ». Nouveau canal Android « Appels Zedeka ».
- Navigateur (site ou appli web ajoutée à l'écran d'accueil) : la notification d'appel reste affichée et ressonne et revibre toutes les 4 s jusqu'à la réponse ou la fin de la sonnerie, puis devient « Appel manqué ». Le navigateur ne laisse pas un site jouer une vraie sonnerie : c'est le son de notification du téléphone.
- Les anciennes applis (2.0.x) gardent la notification d'appel actuelle (un seul son) : installer la 2.1.0.
- Base de données : colonne `ringer` des abonnements aux notifications (migration 0136, ajout seul).

### Appels dans l'appli pour toute l'équipe (plan validé par Rachade le 28 décembre 2026)

- L'équipe Zedeka appelle n'importe quel livreur, restaurant ou marchand dans l'appli : bouton « Dans l'appli » sur les fiches (partenaires, restaurant, marchands, livreurs, détail d'une commande) et nouvelle page Admin « Appels » (menu Livraisons) avec le journal de tous les appels directs (qui, quel membre de l'équipe a décroché, durée, fin).
- Appli livreur : nouvel onglet « Appels ». « Appeler Zedeka » pour tous ; les livreurs salariés voient leurs collègues salariés et peuvent les appeler quand ils sont en service. Les livreurs indépendants ne s'appellent pas entre eux.
- Restaurants (y compris la caisse) et marchands : « Appeler Zedeka » dans l'appli, et bandeau « Équipe Zedeka vous appelle » sur tous les écrans.
- Lignes partagées : un appel vers l'équipe sonne chez tous les membres qui peuvent appeler (pas RH ni comptable), un appel vers un restaurant sonne sur tous ses comptes ; le premier qui répond prend l'appel, refuser ne coupe que chez soi.
- Mêmes limites que l'appel client ↔ livreur : 45 s de sonnerie, 30 min au plus, 6 appels en 10 min, aucun numéro montré, aucun enregistrement, offres de connexion effacées en fin d'appel.
- Applis Android et iOS admin, restaurant et marchand : permission du micro ajoutée (nouvelle version à installer ; dans le navigateur, ça marche tout de suite).
- Base de données : table `DirectCall` (migration 0135, ajout seul).
- Micro refusé sur ordinateur (back-office dans Chrome) : le message dit maintenant où le débloquer (cadenas du site, ou réglages du Mac pour Chrome), et prévient quand une autre appli tient déjà le micro.

### Appel dans l'appli entre le client et le livreur

- Le client appelle son livreur depuis le suivi (bouton vert), et le livreur appelle le client (repas) ou l'expéditeur (colis) depuis sa course, par Internet : aucun numéro n'est montré. Écran d'appel avec Répondre / Refuser, minuteur, micro coupé et Raccrocher.
- Appel entrant : sonnerie et vibration dans la page, et notification qui sonne quand l'appli est fermée (client avec un compte, livreur). Sonnerie de 45 s, appel de 30 min au plus, un seul appel à la fois par commande.
- Mêmes règles que la conversation écrite : ouvert dès que le livreur a accepté la course, fermé à la livraison. En cas d'échec ou sans réponse, l'écran propose l'appel téléphonique normal.
- Le destinataire d'un colis, qui n'a pas l'appli, est toujours appelé au téléphone.
- Courses Zed : le client et le conducteur s'appellent aussi dans l'appli (dès que le conducteur accepte, jusqu'à la fin de la course).
- Bandeau « … vous appelle » partout dans l'appli livreur et dans l'appli client connecté : « Répondre » ouvre la course et décroche d'un geste.
- Accueil livreur, carte « Course en cours » : le bouton « Client » appelle maintenant dans l'appli (il ouvrait l'appli Téléphone). « Restaurant » (avant le retrait) et « Destinataire » (colis) gardent l'appel téléphonique.
- Admin, détail d'une commande : journal des appels (qui a appelé, quand, durée, ou refusé / manqué).
- Relais TURN de Cloudflare Realtime à brancher (TURN_KEY_ID et TURN_KEY_API_TOKEN) pour les réseaux mobiles qui bloquent la voix ; sans lui, STUN seul.
- Applis Android et iOS client et livreur : permission du micro ajoutée (nouvelle version à installer pour appeler depuis l'appli ; dans le navigateur, ça marche tout de suite).

### Vidéos et illustrations gardées par le téléphone

- Les vidéos des Nouveautés (128 Mo au total, 1 à 7 Mo chacune) et les vidéos d'aide n'avaient aucune règle de cache : revenir sur une vidéo déjà vue la retéléchargeait. Elles sont maintenant gardées un jour, puis revérifiées en arrière-plan. Les illustrations des catégories et des services sont gardées une semaine.
- Les vidéos étaient déjà chargées seulement à l'approche (une avant, une après) : rien à changer de ce côté.

### Admin : restaurants que personne ne regarde, et « Aller à… »

- Tableau de bord, bloc « À traiter » : chaque commerce ouvert en ce moment, avec un accès, mais dont l'écran n'a pas donné signe de vie depuis 10 min et qui n'a pas de notifications, apparaît en rouge avec « Appeler ». C'est le cas des 3 commandes annulées de décembre (accès présent, personne devant l'écran). Jusqu'à 5 commerces.
- « Aller à… » (Ctrl K, ou ⌘ K sur Mac) en haut du menu de l'admin : taper quelques lettres trouve une page parmi les plus de 50 du menu (accents et majuscules ne comptent pas, flèches et Entrée).

### Nouveau design, premiers écrans (maquettes du 25 décembre 2026)

- Vrais pluriels partout : « 1 article », « 3 articles », « 0 course », « 2 messages non lus » au lieu de « article(s) ». Règle automatique dans `translate` (français : singulier pour 0 et 1 ; anglais : pour 1).
- Plat ou rubrique sans photo : une illustration de sa catégorie (boissons, grillades, poisson, riz, plats locaux…) au lieu de pastilles « PL », « BO ». La photo du restaurant reste prioritaire.
- Boutons + des plats : plus grands (40 px) et à l'intérieur de la carte, plus collés au bord de l'écran.
- Caisse : la phrase « vous acceptez les conditions » une seule fois sur téléphone ; le bloc « rien à payer » réduit à une ligne, le détail de l'annulation se déplie.
- Lien de suivi avec le code seul (`/suivi/ZD-…`) : le code est rempli, il reste le numéro. Avant : « Commande introuvable ».
- Accueil : une vraie barre de recherche en haut au lieu d'une loupe seule.
- Appli livreur : la course en cours passe tout en haut ; « Devenir Zed » attend la fin de la course.
- Mobile money : « Mixx by Yas » partout à la place de l'ancien nom « T-Money » (conditions, aide, livreur, admin).

### Temps réel d'abord : moins de relectures quand la connexion directe est ouverte

- Avant : même avec la connexion temps réel ouverte, chaque écran relisait l'API à son rythme : suivi client toutes les 4 s, tablette du restaurant toutes les 5 s, livreur toutes les 10 s, compteurs de l'admin toutes les 15 s.
- Maintenant : tant que la connexion temps réel est ouverte (le serveur signale chaque changement), les relectures de secours ralentissent : une par minute pour les suivis et l'admin, toutes les 10 s pour la tablette du restaurant (elle voit vite une session fermée à distance), toutes les 20 s pour le livreur. Dès que la connexion tombe, le rythme rapide reprend tout seul.
- Rien ne change pour la sonnerie : une nouvelle commande arrive toujours par le signal temps réel, la notification et, en secours, la relecture.
- Code : `adaptiveInterval` et `isRealtimeUp` dans `frontend/src/lib/live.ts`.

### Partenaires : devis de livraison à l'avance

- Avant : l'API partenaires donnait le prix de la livraison seulement à la création. Un partenaire (par exemple le Marché de Viewzo) ne pouvait pas montrer le prix à son client avant la confirmation de la boutique.
- Maintenant : `POST /api/partenaires/v1/devis` avec les deux points et le poids renvoie le prix, la distance et un numéro de devis valable 15 min. Une livraison créée avec ce numéro (`quoteId`) garde le prix annoncé.
- Le devis est signé (clé des jetons) et lié au partenaire, aux deux adresses (à 50 m près) et au poids. Rien n'est ajouté à la base.
- Documentation : `backend/API-PARTENAIRES.md`. Tests : `src/partnerQuote.test.ts`.
### Agent MDM signé avec la clé de production

- `mdm/public/agent-mdm.apk` remplacé par la version release signée avec la clé de production (secrets GitHub `ZEDEKA_MDM_*`), contrôlée par `verifier-apk.sh` : pas de débogage, pas la clé de test du dépôt.
- `AGENT_APK_CHECKSUM` (QR de mise en service) mis à jour pour cette clé.
- Téléphones déjà enrôlés avec l'ancien agent (clé de test) : Android refuse la mise à jour signée d'une autre clé. Ils doivent être libérés (code de déblocage ou remise à zéro) puis réenrôlés avec un nouveau QR.

### Site et appli client deux fois plus légers à l'ouverture

- Avant : chaque page envoyait au téléphone tout le dictionnaire anglais (environ 130 Ko compressés), même aux clients en français. C'était plus lourd que React lui-même.
- Maintenant : le dictionnaire est un fichier à part (environ 134 Ko compressés), téléchargé seulement par les visiteurs qui ont choisi l'anglais, puis gardé en cache par le navigateur. Il n'est jamais dans le HTML ni renvoyé à chaque rafraîchissement (suivi d'une commande : chaque minute).
- Page ouverte en anglais : le HTML arrive déjà en anglais, le navigateur attend le dictionnaire avant de prendre la main (pas de passage par le français).
- JavaScript au premier chargement : /app passe de 267 Ko à 134 Ko, une page restaurant de 270 Ko à 138 Ko, l'espace restaurant de 254 Ko à 121 Ko. Plus rapide en 3G à Lomé, moins de données consommées.
- Passer de FR à EN, sans rechargement : le dictionnaire est chargé avant le changement de langue, aucun texte ne reste en français (y compris les textes calculés une fois, comme les titres des rangées de l'accueil). Test : `e2e/tests/i18n.spec.ts`.
- Carte ouverte au scan d'un QR code de table (/t/…) : la table n'est plus lue deux fois par l'API (titre et carte), une seule lecture partagée.

### Appli livreur et admin : réponses de l'API plus rapides

- Temps avant ce changement (page Performance) : l'écran d'accueil du livreur (`GET /api/livreur/current`, appelé toutes les 10 s) répondait en 525 ms en moyenne, et les compteurs du menu de l'admin (`GET /api/admin/nav`) en 304 ms. Le temps après sera mesuré une fois en ligne.
- Cause : plusieurs étapes de lecture faites l'une après l'autre (quatre pour le livreur, six pour l'admin). Les lectures sont maintenant lancées en parallèle ; chacune reste une requête à la base.
- Fil des notifications de l'admin (`GET /api/admin/notifications`, 191 ms avant) : il écrivait dans la base à chaque lecture. Il lit maintenant réglages et fil en parallèle, sans écriture ; les non-lues sont comptées juste après.
- Livreur : une proposition déjà hors délai n'est jamais montrée, même pendant son retrait.
- Nouveau test sur une vraie base : `src/driverCurrent.test.ts`.

### iPhone : l'appli restaurant s'installe et s'ouvre bien sur l'espace restaurant

- Avant : l'icône posée depuis /restaurant ouvrait l'appli client (/app). Les pages de l'espace restaurant donnaient le manifeste de l'appli client, car le fichier app/manifest.ts passait avant celui de l'espace.
- Le manifeste client est maintenant une route déclarée dans le cadre du site. Chaque espace (restaurant, livreur, marchand, admin mobile) donne de nouveau le sien.
- Sur iPhone, une icône déjà posée garde l'ancienne adresse : il faut la supprimer et la poser de nouveau.

### Liens morts et pages qui plantent : une explication et une suite

- Avant : page blanche en anglais (« This page could not be found. »), sans bouton. Journal des erreurs en ligne : 5 plantages sur une page restaurant le 9 décembre, 7 sur le suivi d'une commande le 18 décembre 2026.
- Page introuvable en français ou en anglais, selon le cas : commerce introuvable (lien ancien ou mal recopié), commande introuvable (le suivi demande le code et le téléphone), QR code de table retiré, tablette d'avis plus reliée, lien de prospection périmé, autre lien. Sur une borne, une tablette d'avis ou un lien de prospection, aucun lien vers le reste du site ; dans un espace (admin, restaurant, livreur, marchand, écran du bureau), retour à cet espace.
- Page qui plante : « Réessayer » recharge la page, et le plantage part à l'écran technique avec son « digest » (seule trace d'une erreur du serveur en ligne).
- Lecture de l'API coupée ou en 502/503/504 : refaite une fois avant d'afficher une erreur. Une 500 n'est pas refaite, pour ne pas doubler la charge pendant une panne.
- Suivi d'une commande, validation d'une commande (lien, QR de table) et envoi de colis : la page s'affiche même si les réglages (aide, délai d'annulation, mobile money) ne répondent pas ; l'échec est noté dans les journaux.
- Nouveau test sans navigateur : `e2e/tests/pages-erreur-logique.spec.ts` (textes selon l'adresse, réessai).

### Restaurants : zones de tables et plats sur place

- Les tables se regroupent en zones (ex. tables 1 à 5 « Entrée », 6 à 10 « Rooftop »). Écran Tables et QR codes, côté restaurant et admin.
- Dans chaque zone : un plat peut être retiré de la carte, ou coûter plus (ou moins) cher. L'écart vaut aussi pour ses variantes. Une table sans zone garde la carte et les prix normaux.
- Le client qui scanne une table de la zone voit seulement les plats et les prix de cette zone. Le serveur vérifie aussi à la commande. La zone s'affiche sur la carte et dans l'adresse de la commande (« table 7 (Rooftop) »).
- Plats « sur place uniquement » : toujours cachés en ligne et visibles au scan de la table, mais sans la pastille « Sur place uniquement » à table (gardée à la borne, où le client peut choisir à emporter).
- Migration additive 0128 (tables TableZone et TableZoneItem, colonne RestaurantTable.zoneId).

### Livreurs indépendants : inscription en ligne, à part du Zed

- Nouveau lien « Devenir livreur indépendant » : /livreur/inscription (livraison de repas et de colis). L'inscription Zed (moto-taxi) reste sur /livreur/zed/inscription. Décision de Rachade, 15 déc. 2026.
- Moto, vélo et voiture acceptés. Plaque pour la moto et la voiture. Permis de conduire demandé pour la voiture.
- Réglages > « Inscription des livreurs indépendants » : engins acceptés et pièces à présenter au bureau, par engin.
- Le candidat voit les pièces à apporter. L'équipe les vérifie au bureau et valide dans Livreurs. Les candidatures Zed restent dans Zed.
- Migration additive 0127 (Settings.driverSignupRules, Driver.signupDocuments).

### Suivi d'une commande : plus d'erreur React ; livreur : bandeau juste, sonnerie, étapes hors ligne jamais perdues

- L'heure d'arrivée était écrite « 09:15 PM » par le serveur et « 21:15 » par le téléphone : React refaisait toute la page, avec une erreur dans le journal. Heure et date dans la langue de la page, à l'heure de Lomé (aussi pour la fin d'une offre).
- L'heure d'arrivée prévue ne saute plus d'une minute avant le départ du livreur. L'horloge du suivi garde l'écart entre l'heure du serveur et celle du téléphone (souvent fausse) au lieu de repasser à l'heure du téléphone après une seconde.
- Livreur : le téléphone ne devine plus quelle course est « attribuée par le dispatch ». GET /livreur/current renvoie `forced` pour chaque course en cours : vrai seulement pour une course attribuée d'office à un salarié (affectation créée déjà acceptée, à la même heure), faux pour une course acceptée par le livreur et pour un retrait réservé à l'avance qui commence. Le bandeau ne revient donc plus si la réponse à « Accepter » se perd, ni au retour sur l'accueil : il est effacé pour de bon dès que la course est ouverte, ou si la répartition la retire.
- Course attribuée d'office : la sonnerie retentit (comme pour une proposition) jusqu'à « Voir » ou la fermeture du bandeau ; avant, une seule vibration.
- Étapes validées sans réseau (récupérée, livrée, espèces reçues) : la file n'est plus effacée quand la session expire (401). Chaque étape garde le numéro du livreur qui l'a validée et repart quand ce livreur se reconnecte ; l'écran de connexion affiche « N étape(s) en attente, reconnectez-vous pour les envoyer ». Une étape envoyée pendant une session expirée, un serveur indisponible (5xx) ou trop de demandes (429) est mise en file au lieu d'être perdue, avec un nouvel essai toutes les 30 s. Le serveur ignore une étape déjà enregistrée : un renvoi n'encaisse pas deux fois (test ajouté).

### Audit approfondi du 15 décembre 2026 : toutes les fautes corrigées

- Livreurs : heure de remise limitée (pas d'antidatage), code de livraison bloqué après 5 erreurs, « mauvais point » vérifié contre la position du livreur, primes et retenues comptées une seule fois, propositions sans adresse ni commission, acceptation refusée après annulation, stock rendu à l'annulation.
- Commandes bloquées : alerte cuisine trop longue, prête sans livreur, remise trop longue ; repas jamais acceptée annulée après 20 min (réglable, 0 = arrêt).
- Clients : reçu protégé par la clé du reçu, commandes groupées verrouillées (statut CLOSED), plafond entreprise sur le vrai total, distance max des repas (15 km par défaut, 0 = arrêt).
- Finances : virement verrouillé (pas de double paiement), statut INCONNU, clé anti-doublon des paiements livreurs, remboursements suivis, paie à approuver par le directeur, champs d'argent réservés au directeur.
- MDM : jeton comparé en temps constant, blocage après 5 essais, agent limité au serveur Zedeka.

### Audit du 14 décembre 2026 : trois fuites d'argent corrigées

- Mobile money : une commande livrée n'est plus marquée « payée » sans paiement confirmé par le fournisseur. Pas confirmé à la remise : le livreur encaisse en espèces, et la commande passe en espèces.
- Mobile money refusé à la caisse (client et admin) quand aucun fournisseur de paiement n'est configuré, même si le réglage est ouvert.
- Commande facturée à une entreprise et clôturée par l'équipe : le livreur n'a plus à remettre des espèces qu'il n'a pas reçues (0 F encaissé à la clôture).

### Contrôles automatiques : tests de l'API avant chaque merge, workflows en lecture seule

- Nouveau contrôle « API (types et tests) » sur chaque PR et chaque merge (backend.yml) : vérification des types et plus de 1 100 tests. À rendre obligatoire dans les réglages de la branche (DEPLOIEMENT.md, « Contrôles avant merge »). Le site vérifie aussi ses types avant de se construire.
- Carte du Togo : une PR qui touche carte.yml vérifie la découpe mais ne remplace plus la carte en ligne. Outil pmtiles figé (1.31.2) et vérifié par sa somme SHA-256.
- Release : les 7 APK (dont marchand, borne et avis) sont signés en version release, avec la clé du Play Store. Le Play Store construit aussi marchand, borne et avis.
- Tous les workflows ont des droits limités (lecture seule ; écriture seulement pour le job qui publie). Semgrep et Gitleaks figés et vérifiés. Audit npm étendu à borne et avis.
- Migration additive 0130 : index sur CashCollection.driverId, RestaurantSettlement.restaurantId, OrderItem.menuItemId, DriverIssue.driverId. schema.prisma aligné sur la base (index de 0071, zone des tables, valeurs par défaut des tarifs), avec un test qui bloque tout nouvel écart. Aucune donnée touchée.

### Robot WhatsApp : repas envoyés vers l'appli

- Plus de commande de repas sur WhatsApp (décision de Rachade, 13 déc. 2026). Le bouton « Un repas » disparaît de l'accueil. À « repas », « menu » ou « commander », le robot donne le lien de l'appli, sans alerte à l'équipe.
- Le mot clé (REPAS, REPAS AFFICHE…) reste enregistré pour savoir d'où vient le client.
- Le parcours de commande dans la conversation est gardé dans le code (`FOOD_IN_CHAT = false`) et reste testé.

### Vente en live : achat direct avec numéro, message privé TikTok sans numéro, lecture en arrière-plan

- Fonctionnement précisé par Rachade (12 déc. 2026). Un « je prends » crée toujours le panier et son code ZK. Avec un numéro laissé, le robot WhatsApp de Zedeka lance l'achat. Sans numéro, le vendeur envoie le code en message privé TikTok.
- Le robot demande directement la position : l'acheteur à qui il a écrit n'a pas de code à retaper. Sa première réponse reprend son panier, et s'il envoie sa position, elle sert d'adresse (`liveCartByPhoneForBot`).
- Rapport du live du vendeur : paniers sans numéro (bouton « Copier le message » avec le code), intéressés sans panier, lien vers le profil TikTok, bouton « Contacté ». Zedeka ne voit pas cette liste ; si un acheteur écrit à Zedeka, Zedeka répond.
- Lecture des commentaires en arrière-plan : la tâche planifiée (chaque minute) lit les lives ouverts, même onglet fermé (`syncOpenLives`). Un curseur partagé évite les paniers en double.
- Migration additive `0120_interesses_du_live.sql` (`contactedAt`, `contactedBy` sur `LiveCart` et `LiveComment`).

### Parc mobile (MDM) : revue de sécurité, décembre 2026

- Effacement complet refusé par le serveur sur un téléphone personnel. Propriété limitée à « entreprise » ou « personnel », chaque changement inscrit au journal d'audit.
- Jeton d'enrôlement consommé en une seule opération (deux enrôlements simultanés ne passent plus). Jeton réseau comparé en temps constant, « % » et « _ » sans effet dans l'identifiant Wi-Fi.
- Routes MDM Apple coupées tant qu'elles n'authentifient pas l'appareil (APPLE_MDM_ENABLED). Erreur SQL corrigée : un CheckOut Apple pouvait retirer un appareil Android.
- Installation d'applis : URL en https et empreinte SHA-256 obligatoires ; l'agent vérifie l'empreinte et le nom du paquet avant d'installer. Migration additive mdm 0003 (apps.sha256).
- Agent Android : plus aucune version release signée avec la clé de test publique ; la CI publie la version release (refus d'un APK de débogage) ; débogage USB bloqué sur les téléphones d'entreprise.
- À faire par un humain : créer la clé de production, poser les secrets GitHub ZEDEKA_MDM_*, remplacer mdm/public/agent-mdm.apk et AGENT_APK_CHECKSUM, réenrôler le téléphone (mobile/agent-mdm/README.md, « Clé de production »).

### Vente en live pour les marchands de colis

- Le module « Vente en live » est aussi proposé aux boutiques de l'appli marchand (choix de Rachade, 12 déc. 2026). Zedeka l'allume par boutique dans le backoffice (Marchands, bouton « Live »), avec son tarif : commission sur les ventes du live (10 % par défaut) ou forfait mensuel.
- Raccourci « Vente en live » sur l'accueil de l'appli marchand (`/marchand/live`), seulement si le module est allumé. Même écran que les commerces (`components/live/LiveSalePanel.tsx`) : les articles sont ceux du stock qui ont un prix.
- Le client écrit son code ZK au WhatsApp de Zedeka, envoie sa position et son prénom. Le robot crée un colis du point de ramassage du marchand vers lui, payé à la livraison en espèces (articles et livraison) (`src/liveMerchant.ts`).
- La commission du live est retenue sur le reversement du marchand (`merchantNet`). Pas de paiement avant la livraison (refusé par Rachade).
- Migration `0119_vente_en_live_marchands.sql` : colonnes du module sur `Merchant` ; tables `LiveSession`, `LiveCart` et `LiveComment` reconstruites pour accepter un marchand (`merchantId`) à la place d'un commerce. Les lignes existantes sont recopiées.

### Vente en live, étape 2 : lecture automatique du live

- Case « Lire les commentaires du live automatiquement » au lancement d'un live (compte TikTok obligatoire). Un lecteur tourne dans Cloudflare Containers, un par live (`live-reader/`, classe `TiktokLive` dans `src/liveReader.ts`), et s'arrête 10 min après la dernière demande.
- Le panneau du vendeur lit les nouveaux commentaires toutes les 5 secondes. Un « je prends » sur un article reconnu crée le panier tout seul avec son code ; un nouvel achat du même acheteur s'ajoute à son panier ; « j'annule » annule son panier. Un achat dont l'article n'est pas reconnu est marqué « à noter à la main ».
- Numéro écrit en commentaire : gardé et utilisé (message WhatsApp avec le code) seulement si le vendeur a coché « J'annonce dans le live : laisse ton numéro en commentaire pour recevoir ton code sur WhatsApp ». Sinon il n'est pas gardé.
- Analyse par mots clés, sans frais. Avec la clé `ANTHROPIC_API_KEY` (secret), l'IA Claude lit les commentaires ; en cas d'erreur, retour aux mots clés.
- Rapport de fin de live : nouvelle liste « acheteurs probables sans panier » (achats non reconnus, questions, numéros).
- Si le compte n'est pas encore en direct ou si la connexion coupe : nouvel essai toutes les 30 secondes.
- Migration additive `0118_lecture_du_live.sql` (colonnes du live et du panier, table `LiveComment`).

### Commerces qui ne verront pas la commande : signalés et à appeler

- Constat en ligne du 24 décembre 2026 : 13 restaurants actifs sur 18 et 10 boutiques actives sur 11 n'ont ni mot de passe, ni PIN, ni équipe. Et les 3 seules commandes annulées (18, 18 et 20 décembre) l'ont été chez des restaurants qui AVAIENT un accès : personne ne regardait l'écran.
- « Joignable » ne veut plus dire « a des identifiants » : il faut un accès, et un écran vu depuis moins de 10 min (heure du dernier pouls, notée au plus une fois par minute, ou connexion d'un membre de l'équipe) ou des notifications activées depuis moins de 30 jours.
- Nouvelle commande chez un commerce non joignable (appli, commande saisie, repas planifié, commande groupée) : l'équipe reçoit tout de suite l'alarme « Commerce à appeler » avec le numéro et la raison (« n'a pas d'accès » ou « écran fermé depuis 2 h »). Un commerce qui a un accès reçoit en même temps le SMS « ouvrez votre espace commerce ».
- Une seule alarme par commande : une commande déjà signalée à son arrivée ne sonne plus une 2e fois à 3 min. Plus de SMS « ouvrez votre espace » vers un commerce sans accès.
- Admin : bandeau du nombre de restaurants sans accès sur la page Restaurants ; pastilles « Sans accès : à appeler », « Écran fermé : à appeler » et « Notifications non activées » sur les pages Restaurants, Boutiques et Partenaires. Calculé dans la lecture de la liste existante, sans 2e lecture des commerces.
- Base : colonne `Restaurant.lastSeenAt` (migration additive `0131_restaurant_vu.sql`).
- Tests sur une vraie base : `src/restaurantReach.test.ts`.

### Vente en live (module en option, étape 1)

- Nouveau module « Vente en live » (idée reprise de TackTack), à allumer par commerce dans le backoffice, restaurant ou boutique (décisions de Rachade, 12 déc. 2026, 6 h 56).
- Onglet « Vente en live » de l'espace commerce (gérant et manageuse) : lancer un live, choisir les articles du jour, noter chaque acheteur (pseudo TikTok, articles, variante, choix), recevoir un code ZK1234 à lire à l'antenne, annuler ou rétablir un panier, terminer le live.
- Le client écrit le code au WhatsApp de Zedeka : le robot reprend le panier, demande la position et le prénom, puis crée une commande Zedeka livrée, payée à la livraison (`liveStart` dans `whatsappFood.ts`). Un panier vaut 48 heures.
- Numéro de l'acheteur facultatif, seulement avec son accord (case à cocher). Avec un modèle WhatsApp approuvé par Meta (`BIRD_LIVE_TEMPLATE`, variables `boutique` et `code`), le code lui est envoyé automatiquement. Sans modèle : rien n'est envoyé.
- Rapport de fin de live : paniers commandés, en attente avec numéro, à relancer sans numéro, annulés.
- Tarif par commerce : commission sur les ventes du live (10 % par défaut) ou forfait mensuel. La commission est enregistrée sur la commande.
- Migration additive `0117_vente_en_live.sql` (colonnes du commerce, tables `LiveSession` et `LiveCart`).

### Robot WhatsApp : quartiers dans le récapitulatif

- Le récapitulatif du colis et de la course montre les quartiers au lieu des liens : « Trajet : Agoè Assiyéyé vers Adidogomé » (demande de Rachade, 12 déc. 2026).
- Le quartier vient d'OpenStreetMap (recherche inverse), sinon de notre zone la plus proche. S'il reste inconnu, le lien Google Maps est gardé.
- L'alerte envoyée à l'équipe garde les liens, utiles au livreur.

### Argent, avant l'ouverture du mobile money (revue du 24 décembre 2026)

- Paiement validé : passage à « payé » atomique. Une notification et une vérification simultanées ne notent plus deux remboursements.
- Payé deux fois (seconde demande validée, solde, comptoir, espèces déjà remises au livreur) : la commande n'est pas repassée en mobile money, une ligne « Payée deux fois » est ajoutée à « À rembourser » et la direction est alertée.
- Une seule demande de paiement en attente par commande, garantie par la base (index unique partiel). Une demande remplacée ou expirée validée plus tard est notée à rembourser. FedaPay n'offre pas d'annulation dans notre intégration : point d'accroche `cancelCollect` prévu.
- Toute annulation (client, annulation automatique à 20 min, refus du restaurant, admin, marchand, partenaire) note le paiement mobile money validé dans « À rembourser », une seule fois par paiement. Le passage de chaque minute rattrape un oubli (coupure).
- PIN à 4 chiffres (clients, livreurs, gérants, retraits) : blocage croissant 15 min, 1 h, 24 h, puis jusqu'au code SMS (gérant : nouveau PIN après connexion par e-mail, ou déblocage par l'équipe). Essais faux cumulés, remis à zéro seulement par une connexion réussie. SMS au titulaire après 10 et 20 essais faux.
- Codes promo limités et livraisons offertes réservés avant la création de la commande : plusieurs commandes envoyées en même temps ne prennent plus la même remise. Rendus si la commande est annulée ou pas créée.
- Clé anti-doublon (clientKey) acceptée par la caisse comptoir, la livraison saisie par le restaurant, l'envoi de colis du marchand et les commandes saisies par l'admin.
- API partenaires : codes de remise faux comptés par la base avant la comparaison (au plus 5, même en rafale).
- Boutique suspendue : solde visible, retrait refusé.
- Jeton du directeur révocable : POST /api/admin/security/director-sessions/revoke.
- Site : « Renvoyer la demande » grisé 60 s après une demande en attente (compte à rebours). Mobile money coupé : espèces d'office à la caisse. Point trop loin : bouton « Commander » bloqué avec « Trop loin pour la livraison ».
- Textes de paiement alignés sur l'API : « Mixx by Yas ou Flooz » (au lieu de « T-Money ou Flooz ») ; « Vous payez par mobile money juste après la commande, depuis son suivi. Sans paiement dans les 15 minutes, vous réglez en espèces à la livraison. »
- Clé anti-doublon envoyée par le QR de table, la borne, la caisse comptoir, la livraison du restaurant, l'envoi de colis du marchand et la commande saisie par l'admin.
- Migration additive 0130 (index MobilePayment_orderId_pending_key, MobilePayment.refundNotedAt, pinFailTotal sur Customer, Driver, Restaurant, tables UsageClaim et AdminSecurity).

### Robot WhatsApp : liens share.google

- Un lien share.google (bouton « Partager » de Google sur Android) mène souvent à une recherche Google sans coordonnées. Le robot ne lisait que les coordonnées et répondait « Je n'ai pas trouvé de position » (test de Rachade, 11 déc. 2026, 21 h 49).
- Il fait maintenant comme le formulaire de l'appli : si le lien ne donne pas de coordonnées, il cherche le nom du lieu sur la carte (`pointFromLink` dans `places.ts`).
- Un lien resté illisible est noté dans les journaux (domaine seulement), pour repérer les nouveaux formats.

### Robot WhatsApp : correction « Champ manquant : » (colis et repas)

- Cause : la requête interne du robot vers `/api/parcels` et `/api/orders` partait sans `Content-Length`. Dans le Worker, `express.json()` ne lisait pas le corps, et la demande arrivait vide (test de Rachade, 11 déc. 2026, 21 h 06).
- Correction : `src/internalRequest.ts` envoie toujours la longueur du corps (vérifié dans workerd).
- Quand la demande entière manque, le message dit maintenant « Demande vide : aucune donnée reçue » au lieu d'un nom de champ vide.
- Nouveau test `whatsappInternal.test.ts` : il rejoue le parcours exact (nom + numéro +228 avec espaces, payé par le destinataire, Confirmer), relit la requête comme le Worker l'envoie et la passe à la vraie validation de `/api/parcels` et `/api/orders`.

### Robot WhatsApp : colis et courses créés directement

- COLIS et COURSE : le robot crée lui-même la livraison ou la course après le « Confirmer » du client. Jacqueline n'a plus rien à accepter (demande de Rachade, 11 déc. 2026).
- Colis : départ, arrivée, nom et numéro du destinataire (par exemple « Kossi 90 12 34 56, fragile »), prénom de l'expéditeur, qui paie (moi ou le destinataire), puis récapitulatif avec le prix. Le colis est créé par `POST /api/parcels` (petit colis, 3 kg, en moto, payé en espèces). Le client reçoit le code et le lien de suivi.
- Course Zed : départ, arrivée, prénom, puis récapitulatif avec le prix. La course est créée comme une course saisie au bureau, avec la source `WHATSAPP`, et le conducteur le plus proche est appelé.
- Si le serveur refuse (service fermé, numéro hors Togo, course déjà en cours…), le client est prévenu et l'équipe reçoit une alerte.
- Plat à composer : le robot commande le nombre minimum de pièces.
- Migration 0116 (additive) : `WhatsappBotSession.delivery`.

### Espace restaurant : plus de déconnexion silencieuse en plein service

- Vu en ligne le 19 décembre 2026 : un écran connecté à 19 h a perdu sa session à 7 h pile (durée fixe de 12 h). Il a continué d'interroger l'API pendant trois heures, refusé à chaque fois. L'écran avait l'air normal, mais ne sonnait plus.
- La session se prolonge maintenant toute seule tant que l'écran reste ouvert : 30 jours au plus après la connexion pour l'équipe (caisse, cuisine), 7 jours pour le gérant. Écran fermé plus de 6 à 12 h (selon la dernière prolongation) : il faut se reconnecter.
- Fin de session annoncée la veille : dans les dernières 24 h, bandeau « Reconnectez-vous avant le service », au lieu d'une coupure à l'heure exacte de la connexion, en plein service.
- Mot de passe changé ou « Se déconnecter partout » depuis l'écran même : une lecture partie avec l'ancien jeton est refaite une fois avec le nouveau, sans écran rouge à tort.
- « Se déconnecter partout », mot de passe changé et compte désactivé ferment toujours la session tout de suite, même prolongée.
- Session fermée pendant le service : écran rouge « Cet écran est déconnecté », sonnerie pendant 2 minutes au plus, bouton « Se reconnecter ».
- Coupure Internet : bandeau « Connexion perdue depuis X min » dès la première lecture ratée, aussi en mode caisse ; après 1 min sans nouvelles de l'API, sonnerie distincte (grave) pendant 5 min au plus.
- Alarme des nouvelles commandes : elle suit les commandes en attente une par une (identifiants dans le pouls) au lieu de les compter. Une commande acceptée et une nouvelle dans les mêmes 5 s ne font plus taire la sonnerie ; une commande pas encore ouverte sonne encore après un rechargement.
- Proposition d'activer les alertes : fermée seulement si l'activation a réussi ; après « Plus tard », elle revient au bout de 7 jours.
- Notifications d'alarme (applis Android et iOS) gardées 15 min pour un téléphone hors réseau, au lieu de 60 s. Les offres de course livreur et les appels Zed gardent leur délai de réponse.
- Tests : `src/sessionRenewal.test.ts`, `src/fcm.test.ts`, `e2e/tests/restaurant-session.spec.ts`.

### Nombre de choix par rubrique d'un plat

- Carte (restaurant et backoffice), dans les options d'un plat : **Nombre de choix** par rubrique de suppléments, « au moins » et « au plus » (ex. Accompagnements : au moins 2, au plus 6). Vide : sans limite.
- Fiche du plat côté client : la rubrique affiche « 2 à 6 choix », « Au moins 2 choix » ou « Jusqu'à 6 choix ». Le bouton reste bloqué tant que le minimum n'est pas atteint (« Accompagnements : encore 1 ») et les autres cases se grisent au maximum. Le serveur refuse aussi toute commande hors limites (application, borne, caisse comptoir, WhatsApp).
- Plat à composer (ex. khom) : dans la fiche du plat (Carte), « Pièce choisie en nombre » (ex. boule) et « Minimum de pièces par plat ». Le client choisit le nombre de boules (prix par boule), au moins le minimum ; les accompagnements et la boisson sont comptés une fois par plat. Le ticket affiche « 3 × boule ».
- Migration 0115 (additive) : `MenuItem.choiceLimits`, `MenuItem.unitName`, `MenuItem.minUnits`.

### Commande de repas dans le robot WhatsApp

- Le client écrit **REPAS** (ou « menu », « commander », ou un mot clé des comptes) au +228 78 27 87 44. Le robot montre la liste des restaurants ouverts, puis la carte (rubriques, puis plats, avec « Voir plus » et retour).
- Le plat touché s'affiche avec sa photo, son nom, son prix et sa description. Ensuite viennent la formule, l'accompagnement obligatoire, les choix (piment, sauce…), les suppléments et la quantité. Le panier peut contenir plusieurs plats.
- « Commander » : position (ou lien Google Maps), prénom, puis récapitulatif avec sous-total, livraison au km et total. Paiement à la livraison (le lien Mixx by Yas n'est pas encore branché). « Confirmer » crée la commande par `POST /api/orders` : prix, stock, heures et minimum sont contrôlés comme dans l'appli. Le client reçoit le code et le lien de suivi.
- Commande refusée (restaurant fermé, plat épuisé…), ou client perdu après 3 réponses non comprises : le robot passe la main à l'équipe avec le panier dans l'alerte.
- Backoffice, fiche d'un commerce, **Modules en option > Commande WhatsApp** : seuls les commerces allumés apparaissent dans le robot. À allumer seulement après l'accord écrit du commerce pour montrer ses plats et ses photos. Si aucun commerce n'est allumé, le robot garde l'ancien parcours : l'équipe prend la commande.
- Les commandes du robot portent la source `WHATSAPP`.
- Migration 0114 (additive) : `Restaurant.whatsappEnabled`, `WhatsappBotSession.food`.

### Modules en option allumés par l'équipe, et vente comptoir pour les boutiques

- Backoffice, fiche d'un commerce, **Modules en option** : caisse comptoir, borne de commande, réservations et tablette d'avis. Éteints par défaut ; l'équipe les allume commerce par commerce (décision de Rachade, 11 déc. 2026).
- Module éteint : il disparaît du menu de l'espace commerce, ses routes répondent 403 avec « Demandez-la à l'équipe Zedeka », et la borne ou la tablette d'avis publique ne s'ouvre plus (404).
- Boutiques : la caisse comptoir devient **Vente comptoir**. On touche les articles, on encaisse, et la vente est tout de suite prête à remettre (pas de cuisine, pas de table).
- Migration 0113 (additive) : `kioskEnabled`, `counterEnabled`, `reservationsEnabled`, `feedbackEnabled` sur `Restaurant`.

### Tablette d'avis clients

- Nouvelle tablette d'avis, ouverte sur `/avis/<lien>` au comptoir ou à la sortie. Le client note d'un toucher le goût, la rapidité, l'accueil et la propreté (5 visages), avec un mot et un prénom facultatifs. « Merci », puis la tablette revient à zéro après 6 s.
- Espace restaurant, **Avis clients** (gérant et manageuse, pas la caissière) : créer, copier, changer ou arrêter le lien ; moyennes des 7 et 30 derniers jours et les 50 derniers avis. Les avis restent privés : jamais publiés.
- Migration 0112 (additive) : `Restaurant.feedbackToken`, table `RestaurantFeedback`.

### Robot WhatsApp avec Bird (réponses automatiques pour la livraison)

- Nouveau point d'entrée `POST /api/whatsapp/bird` : Bird y envoie les messages WhatsApp reçus sur le +228 78 27 87 44 (signature vérifiée, doublons ignorés).
- Le robot accueille le client, lit le mot clé de suivi (COLIS, COURSE, REPAS, REPAS AFFICHE, RESTO, LIVREUR), demande repas, colis ou course (boutons), recueille les positions (position WhatsApp, lien Google Maps, coordonnées) et donne le prix de la grille des réglages (500 / 1 000 / 1 500 F, distance par la route). Repas : la grille seulement, l'équipe donne le prix exact.
- Il ne crée pas la course : il envoie une alerte « Commande à confirmer » à l'équipe (fil des notifications, catégorie Commandes) avec le résumé et les liens Google Maps, puis se tait 2 h pour que Jacqueline confirme (décision de Rachade, 11 déc. 2026).
- Il passe aussi la main pour une note vocale, une photo, une demande d'un humain ou une position incomprise 3 fois. Il se tait 2 h dès qu'un membre de l'équipe répond depuis l'appli WhatsApp Business. La nuit (0 h – 6 h, Lomé) : message d'absence, une fois.
- Éteint par défaut : `BIRD_BOT` absent ou `off`, rien n'est envoyé. `test` : réponses seulement aux numéros de `BIRD_BOT_TEST_NUMBERS`. `on` : à tout le monde. Voir DEPLOIEMENT.md, « Robot WhatsApp (Bird) ».
- Migration 0111 (additive) : tables `WhatsappBotSession` et `WhatsappBotEvent`.

### Réservations de table

- Espace restaurant, **Réservations** (menu Commandes, caissière comprise) : noter une réservation prise au téléphone ou au comptoir (jour, heure de Lomé, nom, téléphone facultatif, nombre de personnes, table facultative, remarque).
- Liste par jour avec le nombre de personnes attendues ; boutons « Arrivé », « Pas venu », « Annuler » (et « Remettre en réservée »), avec qui a noté et qui a changé le statut.
- Une même table ne peut pas être réservée deux fois à moins de 2 heures d'écart. Réservation jusqu'à 90 jours à l'avance.
- Migration 0110 (additive) : table `TableReservation`.

### Caisse comptoir : commande saisie pour un client présent

- Espace restaurant, **Commande comptoir** (menu Commandes et bouton vert du mode caisse) : la caissière touche les plats (la fiche s'ouvre pour une taille ou un accompagnement à choisir), règle les quantités, choisit sur place (numéro de table facultatif) ou à emporter, prénom et remarque facultatifs.
- La commande part directement **en cuisine** (déjà acceptée, 15 min), avec qui l'a saisie. « Encaissé maintenant » (coché d'office) la note payée au comptoir avec le nom de la caissière ; sinon le bouton « Encaisser » de la caisse reste disponible.
- Comme la borne et les tables : ni livreur, ni frais, ni commission, l'argent reste au restaurant. Ouvert à toute l'équipe, caissière comprise (`POST /api/restaurant/counter-orders`). Aucune migration.

### Borne de commande (kiosque)

- Nouvelle borne : une tablette posée dans le restaurant, ouverte sur `/borne/<lien>`. Le client choisit ses plats, indique sur place ou à emporter (prénom facultatif) et paie au comptoir. Il reçoit un numéro d'appel du jour (1, 2, 3…) affiché en grand, puis la borne revient seule à la carte après 30 s.
- La commande arrive dans l'espace restaurant comme une commande à emporter, avec le badge « Borne n° 7 ». Ni minimum, ni commission, ni compte client ; paiement noté en espèces au comptoir.
- Espace restaurant, **Tables et QR codes** : créer, copier, changer ou arrêter le lien de la borne (gérant et manageuse). Changer le lien coupe aussitôt l'ancien.
- Migration 0109 (additive) : `Restaurant.kioskToken`, `Order.kioskNumber`.

### Frais de livraison exacts partout, plus de prix par zone

- La position du client est relevée dès l'ouverture de l'appli (accord demandé la première fois). Accueil et recherche affichent les frais exacts de chaque restaurant (« Livraison 1 000 FCFA »), calculés comme à la commande : distance par la route entre le client et le restaurant (un seul appel pour toute la liste).
- Page du restaurant et caisse : le même prix exact, donné par l'API (`/api/restaurants/:slug/delivery-fee`).
- Plus de facteur de zone dans le prix : le mode « Par zone » disparaît des Réglages (un ancien réglage « Par zone » se lit comme la grille), le prix de zone disparaît de l'écran Zones, et une position inconnue n'est plus remplacée par le centre d'une zone. Les zones restent pour placer les livreurs et répartir les courses ; aucune donnée supprimée.
- La position du client reste seulement en mémoire, jamais gardée sur le téléphone (décision du 10/12/2026) : relevée à chaque ouverture (adresse enregistrée choisie : sa position, relue sur le compte). L'ancienne copie `zedeka.position` est effacée.
- « Livrer à » : « Ma position actuelle » ou une adresse enregistrée (avec sa position) ; plus de liste de zones. Position refusée : « dès » reste affiché, avec « Voir les frais exacts ».

### Page restaurant : position du client relevée à l'ouverture

- Dès l'ouverture de la page d'un restaurant, l'appli relève la position du client (son accord est demandé la première fois) : la case « Livraison » montre tout de suite le prix pour sa distance au restaurant. Refus ou GPS éteint : dernière position connue, sinon « dès » le minimum. Pas de demande à table (QR code).

### Paiement mobile money (Mixx by Yas, Flooz) sur le compte marchand de Zedeka

- Suivi de commande : « Payer maintenant ». Le client choisit Mixx ou Flooz, reçoit la demande sur son téléphone et la valide avec son code. La commande passe « payée » dès la confirmation.
- Sans paiement confirmé en 15 minutes, la commande repasse en espèces à la livraison : le livreur encaisse.
- Admin, Finances : « Verser maintenant » sur un relevé envoie le montant au numéro du restaurant ; le relevé est réglé quand l'opérateur confirme. Versement à un livreur indépendant (montant et motif). Liste des paiements reçus et des versements.
- Fournisseur : FedaPay pour commencer (mode test tant que les clés réelles ne sont pas posées), remplaçable par l'API directe de Yas. Coupé tant que les secrets ne sont pas posés et que le réglage « mobile money » est éteint.

### Page restaurant : prix de la livraison toujours lisible

- Case « Livraison » des quatre chiffres : « dès » passe en petit au-dessus du prix, qui n'est plus coupé (« dès 50… »), même sur un petit téléphone. Les chiffres s'adaptent à la largeur de l'écran.
- Sans avis : « Nouveau / aucun avis » au lieu de « pas encore… ».

### Page restaurant : rubriques sur deux lignes qui défilent

- Les tuiles des rubriques tiennent sur deux lignes et défilent de gauche à droite (la colonne suivante dépasse au bord), au lieu d'une longue grille.
- Les mots trop longs (« Combinaisons », « accompagnements ») sont coupés avec un trait d'union au lieu d'être tronqués.

### Page restaurant : rubriques en tuiles, code promo et prix de la livraison

- Sous le nom du restaurant, une ligne de quatre chiffres : note et avis, achat minimum, prix de la livraison, délai en minutes.
- Le prix de la livraison suit la distance entre le client et le restaurant (même calcul que la caisse : grille, au km ou par zone). Sans position connue : « dès » le prix minimum.
- Billet « Ajouter un code promo » : le client saisit son code (vérifié tout de suite), ou prend l'offre du restaurant. Le code est repris tout seul à la caisse ; une condition qui manque (minimum, compte) s'affiche sous le code.
- Rubriques de la carte en tuiles, deux par ligne, avec la photo d'un plat. Chaque rubrique montre ses plats en carrousel de photos ; « → » ouvre la liste complète avec les descriptions (une petite rubrique est tout de suite en liste).
- Recherche dans la carte (« Rechercher dans … ») en bas de l'écran sur téléphone.
- Backoffice, fiche d'un restaurant : « Achat minimum (FCFA) » réglable par l'équipe (le gérant le règle toujours dans ses réglages). Le prix minimum de la livraison reste dans Réglages, Prix des repas.

### Appli de prospection terrain : localisation demandée à l'ouverture

- Le lien terrain demande l'autorisation de localisation dès l'ouverture (fenêtre du navigateur), avec un bouton « Réessayer ».
- En cas d'échec, explication claire selon le cas (refusée, GPS éteint, trop long) et étapes pour Android (Chrome) et iPhone (Safari), plus le cas du lien ouvert dans WhatsApp.
- On peut continuer sans localisation : check-in, fiches et missions partent sans position. Un bandeau le rappelle, avec un bouton « Activer ».
- Le GPS précis est essayé d'abord, puis la position réseau s'il ne répond pas.

### Prospection du jour et résultats des visites

- Admin, Prospects : carte « Prospection du jour », en haut de la page. Elle montre les premières visites de Romeo et les relances d'Emefa de la liste préparée chaque matin (adresse, accroche, bouton Appeler, lien WhatsApp avec le message prêt), jour par jour.
- Pour chaque visite ou relance, l'équipe note le résultat d'un geste (intéressé, RDV pris, pas intéressé, fermé ou absent, pas faite, relance envoyée) avec un mot facultatif. Un intérêt ou un RDV ouvre la fiche du prospect (étape « Visite effectuée » ou « Rendez-vous »), ou fait avancer celle du même numéro.
- Bandeau des visites des 30 derniers jours restées sans résultat, à noter en retard, et bilan sur 30 jours.
- Import : bouton « Importer une liste » (fichier `AAAA-MM-JJ.md` ou texte collé), et `backend/scripts/liste-du-jour-sql.ts` pour la routine du matin. Une visite déjà importée et son résultat ne changent jamais.
- Migration 0102 (additive) : table `ProspectVisit`.

### Prospections planifiées

- Admin, Prospects : carte « Prospections planifiées ». On choisit le prospecteur (son lien), le jour, le lieu ou le commerce, le quartier, une consigne, et on place le lieu sur la carte. Annulation possible tant qu'elle n'est pas faite.
- Sur son lien, le prospecteur voit ses missions (aujourd'hui, à venir, en retard) avec l'itinéraire, ajoute des fiches rattachées à la mission (« Fiche ici ») et la termine sur place : sa position GPS et la distance au lieu prévu sont gardées.
- Suivi : missions prévues, faites (par qui, à combien de mètres, compte rendu, alerte si terminée à plus de 300 m) et manquées (jour passé). Elles apparaissent aussi sur la carte de la prospection.
- Migration 0101 (additive) : table `FieldMission`, colonne facultative `SalesLead.fieldMissionId`.

### Prospection sur le terrain : un lien par prospecteur

- Admin, Suivi CRM > Prospects : carte « Liens des prospecteurs ». On crée un lien par prospecteur (nom, numéro facultatif), on le copie ou l'envoie par WhatsApp, et on le termine quand il ne sert plus (le lien ne s'ouvre plus, les fiches restent).
- Page du lien `/terrain/<jeton>` (téléphone, sans compte) : fiche de chaque commerce visité avec nom de la structure, responsable, numéro, domaine (restaurant, maquis, boutiques par catégorie, vente en ligne, entreprise…), position GPS prise sur place ou placée sur la carte, quartier, repère, horaires d'ouverture par jour, intérêt (veut être sur Zedeka, à rappeler, pas intéressé) et remarques. Brouillon gardé sur le téléphone.
- Si le responsable est d'accord, le prospecteur crée son compte sur place : il choisit lui-même son code PIN et accepte les conditions des partenaires. Restaurant : commerce créé masqué (carte à ajouter par l'équipe), connexion à l'espace restaurant par numéro et PIN. Autre commerce : compte marchand (appli marchand). Un numéro déjà utilisé est refusé. L'équipe est prévenue.
- Les fiches arrivent dans les prospects (étape « Visite effectuée », ou « Perdu » si pas intéressé) avec le prospecteur comme commercial, la position, les horaires et le lien vers le compte créé.
- Check-in du prospecteur à l'ouverture du lien (prénom et nom, position GPS), valable la journée. Chaque nouvelle fiche part avec la position GPS du prospecteur à cet instant (obligatoire) ; le prospecteur du check-in devient le commercial de la fiche.
- Admin : « Carte de la prospection » (7, 30 ou 90 jours) avec un point par fiche et un cercle par check-in, une couleur par prospecteur, et un tableau fiches, comptes, check-ins et quartiers par prospecteur (clic : ne montrer que lui).
- Compte créé : message de bienvenue prêt à envoyer sur WhatsApp au numéro du responsable (lien de connexion, vidéo d'explication, numéro officiel +228 78 27 87 44). Vidéos tutoriels Restaurant et Marchand servies par le site (`/tutoriels/`). L'envoi automatique depuis le numéro officiel viendra avec WhatsApp Business.
- Migration 0100 (additive) : tables `FieldLink` et `FieldCheckin`, colonnes facultatives sur `SalesLead`.

### API partenaires (Asigame Live) : livraisons dans les deux sens

- API 1 : un partenaire envoie ses commandes à livrer (`POST /api/partenaires/v1/livraisons`, clé `zdk_…`). Zedeka a un délai de priorité (60 s par défaut) ; sans livreur Zedeka, la course est rendue au partenaire. Statuts renvoyés au partenaire, signés (HMAC-SHA256).
- API 2 : une course Zedeka sans livreur après 120 s (par défaut) est proposée au partenaire ; un de ses livreurs l'accepte, envoie position et statuts, et le client Zedeka le voit sur son suivi. Zedeka garde le support.
- Nouvelles tables `ApiPartner` et `PartnerOrder` (migration 0098, additive). La table des commandes n'a pas de nouvelle colonne : D1 limite une table à 100 colonnes.
- Partenaires gérés par le directeur (`/api/admin/api-partners`). Documentation : backend/API-PARTENAIRES.md.
- Sécurité : une course rendue par le partenaire ne peut plus être reprise ; plus d'accès du partenaire à une course réattribuée à un livreur Zedeka ; repas « récupéré » seulement une fois prêt ; redirections non suivies ; limite dédiée de 600 requêtes/min.
- Finances : carte « Reversements des partenaires ». L'argent encaissé par les livreurs du partenaire est reversé à Zedeka, puis marqué « versé » (migration 0099, additive).

### Bilan de 6 h : rapport du dépôt du jour

- GitHub lançait le workflow « Bilan quotidien » vers 16 h au lieu de 5 h 30 : le bilan de 6 h lisait le rapport de la veille. L'API le lance elle-même à 5 h 30 avec le secret facultatif `GITHUB_DISPATCH_TOKEN` (jeton à grain fin, « Actions : lecture et écriture », dépôt ZEDEKA seulement ; voir DEPLOIEMENT.md).
- 7 h : le bilan est refait si le rapport du dépôt manque ou date d'un jour précédent (avant : seulement s'il manquait) ; sans le jeton, comme avant.

### Photos des plats et vidéos des boutiques : type servi fixé par l'extension

- Le type envoyé au navigateur (image/jpeg, image/png, image/webp, video/mp4, video/webm) vient de l'extension du nom, déjà vérifiée, et plus du type rangé avec le fichier : un fichier ne peut jamais partir en text/html (2 alertes graves de Semgrep, express_xss).
- Bilan du 25 novembre relancé après les corrections : 0 critique (6 avant), 4 élevées (27 avant, toutes dans l'outil en ligne de commande de Prisma), aucun secret, 678 tests réussis, types OK.

### Site : outils de build à jour (OpenNext 1.20.18, Next.js 15.5.29)

- Next.js 15.5.29 : corrige deux failles (images SVG, cookie HttpOnly exposé sur les routes Edge).
- OpenNext 1.20.18 ; postcss 8.5 et glob 14 imposés aux outils de build : « npm audit » du site à 0.
- Fichiers de public/ servis seulement à leur chemin exact (html_handling et not_found_handling à « none »), comme l'exige la nouvelle version d'OpenNext pour ne pas contourner le middleware.
- Choix d'un point sur la carte : « Valider ce point » reste grisé tant que la carte n'est pas chargée (un appui trop tôt ne faisait rien).

### API : zod 4 (faille de saturation mémoire corrigée)

- zod 3 → 4.6.7 : corrige la faille GHSA-mrhx-c7xc-m3w5 (saturation de la mémoire par une donnée envoyée à l'API).
- Messages d'erreur en français conservés (champ obligatoire, type invalide, longueur, valeur non autorisée).
- Modifications partielles (PATCH) : un champ absent n'est plus remplacé par sa valeur par défaut.

### Bilan de sécurité : moins de fausses alertes, dépendances des applis à jour

- Bilan du dépôt : les valeurs de test (fichiers *.test.ts, e2e/env.mjs) ne comptent plus comme secrets ; la vérification des types de l'API passe par « npm run typecheck » (types du Worker créés avant) et ses erreurs restent visibles dans le journal ; les failles graves de Semgrep sont listées en premier, avec leur ligne.
- Rapport du dépôt absent au bilan de 6 h (workflow GitHub en retard) : le bilan du jour est refait à 7 h.
- Tests de santé de l'API : une route en échec ou lente est testée une seconde fois avant d'être signalée.
- Tâches automatiques « positions », « hors ligne » et « utilisateurs en ligne » : un nouvel essai après une coupure passagère de la base.
- Applis mobiles : @capacitor/assets 4 (générateur d'icônes) ; plus aucune dépendance vulnérable (tar, sharp).
- Workflows GitHub : toutes les actions épinglées par leur numéro de version exact.

### Admin : saisie manuelle des demandes reçues par téléphone ou WhatsApp

- Nouveau bouton « Nouvelle commande » sur la page Commandes (/admin/commandes/nouvelle), ouvert au directeur, à l'adjoint, à la managerin et au dispatcheur.
- Trois saisies : course Zed (départ sur la carte, destination facultative avec prix fixé d'avance, réservation possible ; le client est retrouvé ou créé par son numéro), envoi de colis (même prix et même répartition qu'un colis de l'appli) et livraison de repas (plats choisis sur la carte du restaurant, qui l'accepte comme une commande de l'appli).
- Canal d'origine obligatoire (téléphone, WhatsApp, au bureau, autre) et nom de la personne qui a saisi, affichés dans la liste et le détail des commandes et dans les courses Zed. Bouton « Calculer le prix » avant d'enregistrer, puis message de confirmation prêt à envoyer au client sur WhatsApp (avec le lien de suivi).
- Courses saisies au bureau des dernières 24 h suivies sur la même page (Zed qui a accepté, numéro du conducteur).
- API : GET /api/admin/orders/manual/options, GET /api/admin/orders/manual/menu/:id, POST /api/admin/orders/manual/{ride,parcel,food} (avec « preview » pour le prix seul), GET /api/admin/orders/manual/rides.
- Migration 0086 (additive) : colonne `createdBy` sur Order, colonnes `source` et `createdBy` sur ZedRide.

### Appli livreur : ne passe plus hors ligne toute seule

- Cause : téléphone en veille (écran éteint, appli en arrière-plan), Android endort l'appli et elle ne donne plus signe de vie ; au bout de 30 min, le serveur mettait le livreur hors ligne alors qu'il attendait des courses.
- Un livreur qui a activé les alertes (appli installée ou notifications du navigateur) reste en ligne jusqu'à 4 h sans signe de vie : l'alerte de course réveille quand même son téléphone. Sans alertes : 30 min, comme avant.
- Passé hors ligne par le serveur (pas par lui) : remis en ligne tout seul dès que l'appli se réveille, dans les 6 h. Pas de remise automatique si le leasing est bloqué ou si un salarié a rendu sa moto du parc (il en choisit une).
- Migration 0085 (additive) : colonne `autoOfflineAt` sur Driver.

### Appli mobile de l'admin (« Zedeka Pilote »)

- Nouvelle page /admin/mobile, faite pour le téléphone et installable sur l'écran d'accueil (manifeste servi hors de /admin, que Cloudflare Access protège). Directeur et adjoint seulement ; lien « Appli mobile » dans le menu Gestion.
- Quatre onglets : Aperçu (livrées et objectif du jour, à attribuer, en cours, livreurs libres, commerces ouverts, temps moyen, vitalité de l'appli, dernières alertes critiques), Livraisons (l'écran du bureau en poche : par type, par heure contre hier, terrain, meilleurs livreurs, dernières commandes), Technique (l'écran technique en poche : vitalité, en ligne, signes vitaux, erreurs en direct, anomalies, quoi améliorer, bilan du jour) et Alertes.
- Mise à jour en direct : à chaque commande qui change (temps réel de l'admin), toutes les 30 s et au retour sur l'appli.
- Alertes critiques en notification, même appli fermée. Réglage par appareil « Alertes critiques seulement » (activé par défaut depuis l'appli mobile) : le téléphone ne reçoit que les urgences (alarmes : commande sans réponse, course refusée, créneau manqué…) et les alertes techniques ; le PC du bureau continue de tout recevoir.
- API : GET /api/admin/screens/live (les deux écrans en une lecture), POST /api/admin/push/critical (réglage de l'appareil).
- Migration 0083 (additive) : colonne `alarmOnly` sur PushSubscription.

### Écran technique, étape 4 : santé de l'API, anomalies et « quoi améliorer »

- Toutes les 5 minutes, l'API teste ses routes essentielles comme un visiteur (santé, zones, restaurants, conditions, catégories de colis, promos). Une route en panne ou plus lente que 3 s entre aussitôt dans les erreurs en direct. Nouveau signe vital « Tests de santé de l'API » (routes qui répondent, par exemple 6/6).
- Relevés toutes les 5 minutes : commandes passées, requêtes, erreurs et temps de réponse de l'API.
- Anomalies : chaque relevé est comparé à la même heure des 4 mêmes jours de semaine précédents (commandes en forte baisse ou en pic, erreurs inhabituelles, API plus lente, peu de livreurs en ligne, utilisateurs en chute, routes en panne). Elles s'affichent sur l'écran technique ; les graves préviennent le directeur et l'adjoint (fil « Technique »), au plus une fois par heure.
- « Quoi améliorer » : jusqu'à 6 propositions classées, les plus graves d'abord (failles du bilan du jour, dépendances vulnérables, certificat bientôt expiré, routes en erreur, erreurs fréquentes, routes lentes, pages lentes sur téléphone, motifs d'annulation en hausse sur 7 jours).
- Pas de nouvelle migration : les relevés vont dans la table TechSample (migration 0082).

### Écran technique, étape 3 : bilan quotidien de sécurité et d'état

- Chaque matin à 6 h (UTC), l'API se contrôle elle-même : en-têtes de sécurité du site, routes essentielles de l'API (réponse et temps), routes protégées fermées sans connexion, CORS fermé aux sites inconnus, erreurs sans trace technique, gros envois refusés (413), limites anti-abus en place (connexion, codes SMS), migrations de la base à jour, base joignable, écrans du bureau muets.
- Chaque jour à 5 h 30, le dépôt GitHub fait son propre bilan (workflow « Bilan quotidien ») : dépendances vulnérables de l'API, du site et des applis mobiles (npm audit), secrets dans le code (Gitleaks), failles connues (Semgrep), tests et types, certificat HTTPS (jours restants). Le résultat est publié sur la branche « bilan » et ajouté au bilan de 6 h. Aucun secret à configurer. Le workflow « Sécurité » tourne aussi chaque jour au lieu du lundi.
- Faille critique : alerte au directeur et à l'administrateur adjoint (fil « Technique », sonnerie), au plus une fois toutes les 12 h ; chacun peut couper ce fil dans ses réglages de notifications.
- Nouvelle page Admin > Bilan du jour : les 60 derniers jours, le détail par partie (API, appli en ligne, code et dépendances), « Relancer le bilan » à la demande, export en PDF (impression) et en CSV pour Excel. Directeur et adjoint seulement.
- Le bilan compte dans la note de vitalité de l'écran technique (15 points) tant qu'il a moins de 36 h.
- API : une requête au JSON illisible répond 400 « Requête invalide » et un envoi trop gros 413, sans détail technique (avant : 500).
- Migration 0082 (additive) : table SecurityAudit, gardée 365 jours.

### Écran technique, étape 2 : l'écran mural

- Nouvelle page zedeka.poinderecharge.com/ecran-technique, à ouvrir sur n'importe quel écran (télé, ordinateur, tablette). Branchement par code comme l'écran du bureau : la page affiche un code, le directeur le tape dans Admin > Écran du bureau > Brancher ; l'écran est enregistré comme « Écran technique » (une clé d'écran du bureau ne voit pas ces données).
- Six zones : vitalité (note sur 100 : disponibilité, erreurs, temps de réponse, base, tâches automatiques, temps réel, sécurité), utilisateurs en ligne par appli avec la courbe du jour comparée à la semaine dernière, signes vitaux de l'API, erreurs en direct, quoi améliorer (routes lentes et en erreur en attendant l'étape 4), bilan du jour (étape 3).
- Le fond passe à l'orange ou au rouge quand la note baisse ; « Plus de nouvelles depuis X min » si l'écran perd la connexion. Relu toutes les 30 s et à chaque nouvelle erreur (temps réel).
- Migration 0082 : colonne « kind » sur DisplayScreen et ScreenPairing (valeur par défaut OFFICE, écrans existants inchangés).

### Écran technique, étape 1 : erreurs en direct et utilisateurs en ligne

- Journal des erreurs : chaque réponse 5xx de l'API, chaque échec d'une tâche automatique (cron) et chaque plantage d'écran sur un téléphone (erreur JavaScript, au plus 5 par page) sont regroupés par empreinte (source, route, code, message raccourci) et par tranche de 5 minutes, avec un compteur. Les messages perdent leurs chiffres, adresses e-mail et liens.
- Utilisateurs en ligne : chaque onglet ouvert (client, livreur, restaurant, marchand, équipe) tient une connexion temps réel « présence » ; l'écran technique compte ces connexions par appli. Actifs du jour : chaque appareil compté une fois par jour par une empreinte à sens unique d'un identifiant tiré au hasard. Relevé toutes les 5 minutes pour comparer à la même heure la semaine dernière.
- Admin > Performance de l'appli : nouvelle partie « En direct » (en ligne maintenant par appli, actifs du jour, erreurs de la dernière heure), relue toutes les 15 s. Directeur et adjoint seulement.
- Conservation : erreurs 30 jours, actifs du jour et relevés 90 jours.
- Migration 0082 (additive) : tables ErrorEvent, ActiveDay et TechSample.

### Écran du bureau : branchement par code, sur n'importe quel appareil

- L'écran est une simple page web (zedeka.poinderecharge.com/ecran) : télé connectée, ordinateur, tablette ou Raspberry Pi.
- Plus de lien à recopier : l'écran affiche un code à 6 chiffres (renouvelé toutes les 15 min), le directeur le tape dans Admin > Écran du bureau > Brancher, l'écran reçoit sa clé et démarre. « Débrancher » l'arrête et lui fait afficher un nouveau code.
- La clé ne passe jamais par l'admin ; l'écran la retire avec un jeton connu de lui seul (seule son empreinte est gardée), une seule fois.
- Guide réécrit pour tous les appareils ; le script du Raspberry Pi n'a plus besoin de lien.
- Migration 0081 (additive) : table ScreenPairing.

### Zedeka+, fidélité et publicité dans l'appli

- Zedeka+ : abonnement des clients (2 500 FCFA par mois par défaut) qui offre la livraison des repas dès 3 000 FCFA de panier (remise et panier minimum réglables). Le client le demande dans Profil > Fidélité et Zedeka+ ; l'équipe est prévenue (finances), encaisse en espèces ou mobile money et l'active dans Admin > Zedeka+ (1 à 12 mois, prolongation, arrêt, recherche d'un client). La remise s'applique d'office à la caisse, sans se cumuler avec un code promo ni une livraison offerte.
- Points de fidélité : 1 point par 100 FCFA du total des commandes livrées (repas, colis, boutiques) à partir du 23 novembre 2026 ; 300 points valent une livraison offerte, proposée à la caisse avec celles du parrainage (« Utiliser une livraison offerte »). Une commande annulée rend ses points.
- Défis des livreurs : Admin > Défis livreurs lance un objectif (nombre de livraisons sur une période, prime) ; le livreur suit sa progression dans « Mes défis » ; l'équipe voit le classement et note la prime versée (le livreur est prévenu).
- Mises en avant payées : Admin > Mises en avant place un restaurant ou une boutique en tête des listes avec le badge « Sponsorisé », à la semaine (5 000 FCFA par défaut), jusqu'à une date de fin.
- Réglages : nouvelle section « Zedeka+, fidélité et mises en avant ».
- Migration 0063 (additive) : tables PlusPayment, DriverChallenge, DriverChallengeReward et SponsorPayment ; colonnes sur Customer, Order, Restaurant et Settings.

### Assurance et micro-crédit des livreurs

- Appli livreur > Profil > Assurance et crédit : demande d'assurance (accident, moto, santé, responsabilité civile) ou de micro-crédit (réparation, équipement, apport pour une moto, urgence ; montant et durée), suivi de chaque étape, partenaire, montant accordé, remboursements avec une barre de progression ; déclaration de sinistre sur une assurance en cours. Une demande se retire tant qu'elle n'est pas transmise. Un seul crédit à la fois.
- Admin > Assurance et crédit : demandes à traiter, transmission à un partenaire (nom et référence saisis à la main, aucun partenaire branché), acceptée ou refusée, contrat en cours (montant accordé, total dû, mensualité ou prime, dates), remboursements et primes notés (espèces, Flooz, T-Money), clôture automatique du crédit remboursé. Le livreur est prévenu à chaque étape.
- Migration 0077 (additive) : tables RiderFinance et RiderFinancePayment.

### Recharge et échange de batteries ouverts à toutes les motos

- Page publique /recharge : stations de Zedeka (recharge sur borne, échange de batterie ou les deux), prix, horaires, itinéraire. Réservation d'un créneau sans compte (nom, numéro, plaque) jusqu'à 7 jours à l'avance, ticket avec un code à montrer à la station, annulation, ticket retrouvé avec le code et le numéro. Trois réservations à venir au plus par numéro ; le dernier créneau n'est jamais vendu deux fois.
- Admin > Recharge : réservations du jour (par station, recherche par code, plaque ou numéro), passage sans réservation, arrivée, fin de séance payée (espèces, Flooz ou T-Money avec la référence), absent, annulé ; stations (bornes, baies d'échange, prix, horaires, durée des créneaux). Chiffres du jour et du mois, dont les motos hors Zedeka.
- Appli livreur > Profil : lien vers la recharge.
- Migration 0076 (additive) : tables ChargingStation et ChargingBooking.

### Logistique des e-commerçants, gestion de stock et caisse (POS)

- Appli marchand > Stock : articles avec prix de vente, référence, seuil d'alerte, stock en boutique et stock à l'entrepôt Zedeka, entrées et sorties avec motif, historique des mouvements. Alerte « stock bas » quand le stock total atteint le seuil.
- Appli marchand > Caisse : vente au comptoir du stock boutique (prix de la fiche, jamais au-delà du stock), remise, espèces avec monnaie à rendre ou Flooz / T-Money avec la référence, ticket numéroté imprimable, ventes du jour par moyen de paiement, articles les plus vendus, annulation le jour même (articles remis en stock). Une vente renvoyée après une coupure n'est pas comptée deux fois.
- Appli marchand > Logistique : dépôt de marchandise annoncé (pris ou non dans le stock boutique), compté par l'équipe à l'entrepôt ; expédition d'un colis depuis l'entrepôt (ramassage à l'entrepôt, paiement à la livraison reversé comme avant) ; retours ; frais logistiques. Sur un colis : articles sortis de l'entrepôt, demande de retour (en route, ou 14 jours après la livraison).
- Admin > Logistique : dépôts à recevoir (quantités comptées, emplacement), colis à préparer, stock de chaque marchand (corrections avec motif), retours (à ramener, à l'entrepôt, remis en stock ou rendu au marchand, avec ou sans frais), frais à retenir, réglages de l'entrepôt (adresse : vide = stockage fermé, stockage 25 F par article et par mois, retour 500 F).
- Colis de marchand annulé par l'équipe : articles remis en stock avant le ramassage, retour ouvert après. Frais de stockage du mois calculés le 1er du mois ; frais retenus sur le prochain reversement du marchand, dans la limite du montant reversé.
- Migration 0075 (additive) : tables StockItem, StockMovement, StockDeposit, ParcelReturn, LogisticsCharge et PosSale, une colonne sur Order (stockLines), cinq réglages.

### Écran du bureau (Raspberry Pi + grand moniteur)

- Nouvelle page /ecran pour un moniteur au bureau, en rotation automatique (ou fixe avec `&vue=compteur` / `&vue=carte`) : livraisons du jour en grand, jauge de l'objectif, comparaison avec hier à la même heure, record, chiffres du jour (reçues, en cours, repas, colis, boutiques, temps moyen, courses Zed), commandes heure par heure, classement des livreurs du jour et fil des commandes en direct ; carte avec restaurants et boutiques (ouverts, commandes en cours), livreurs (libres, en course, sans position) et compteurs du terrain.
- Motivation : bandeau et sonnerie à chaque nouvelle commande, confettis et fanfare toutes les 10 livraisons, à l'objectif du jour et au record battu.
- Temps réel par le canal de l'équipe (WebSocket), relectures régulières en secours, rechargement toutes les 6 h, écran gardé allumé.
- Admin > Écran du bureau (directeur) : création des liens d'écran (clé montrée une seule fois, seule son empreinte est gardée), révocation, objectif du jour (sinon automatique : moyenne des 7 derniers jours + 10 %). Accès en lecture seule, sans téléphone, adresse ni nom de client ; livreurs affichés par prénom et initiale.
- Guide d'installation sur Raspberry Pi (Chromium kiosque, démarrage automatique, pas de mise en veille) : `ecran-bureau/` dans les fichiers du projet.
- Migration 0074 (additive) : table DisplayScreen et réglage screenDailyGoal.

### Ressources humaines et comptabilité dans l'admin

- Deux nouveaux rôles d'équipe (Admin > Équipe) : « Ressources humaines » et « Comptable ». Chacun n'ouvre que ses écrans ; l'administrateur adjoint consulte les deux sans les modifier ; le directeur garde tout. Aucun rôle existant ne change.
- Admin > Ressources humaines : fiches des employés (identité, contact, CNSS, poste, service, contrat CDI/CDD/stage/prestataire/journalier, essai et fin de contrat, salaire, mode de paiement), départs, fiches créées d'un clic pour les livreurs salariés, congés et absences (demande, acceptation, solde des congés payés au prorata, jours du lundi au samedi), documents (PDF ou photo, dans R2), alertes des fins de contrat et d'essai à 30 jours, paie du mois (salaire de la fiche, retenue des absences non payées à salaire ÷ 26 par jour, primes et retenues, validation, export CSV).
- Admin > Comptabilité : comptes de trésorerie (caisse, mobile money, banque) avec soldes, journal des recettes et dépenses par catégorie (une écriture ne s'efface pas : elle s'annule avec son motif), virements entre comptes, paiement des salaires validés par les RH (écrit au journal), synthèse d'une période avec les chiffres de la plateforme (revenu des commandes, espèces des livreurs, reversements, leasing, plans Zed, abonnements), paiements des livreurs, abonnements des commerces, export CSV pour Excel.
- Le comptable ouvre aussi Finances, Rapport et Leasing motos (consultation, confirmation des paiements et espèces au bureau).
- Migration 0073 (additive) : tables Employee, EmployeeLeave, EmployeeDocument, Payslip, FinanceAccount et LedgerEntry.

### Plaque de la moto du parc dans « Ma moto » (livreurs salariés)

- « Ma moto » (profil et accueil) montre au salarié la plaque, le modèle et la photo de la moto du parc avec laquelle il travaille aujourd'hui, et qui la lui a donnée (répartition) ou s'il l'a prise lui-même.
- Check-in avant le service : le salarié prend sa moto du jour, ou en change, depuis « Ma moto », sans passer en ligne. Refusé pendant une course (le client suit la plaque).
- Quand la répartition ou le directeur attribue une moto, le livreur reçoit une notification avec la plaque.
- Aucune migration.

### Nettoyage (fusion restaurants et boutiques, étape 6)

- L'ancienne boutique de l'application marchand est retirée : écrans produits, bannières, vente en ligne, aperçu et commandes boutique, leurs routes d'API, la fiche boutique côté client et l'onglet « Vente en ligne » de l'admin. Les boutiques passent par l'espace commerce, comme les restaurants.
- Migration 0062 (accordée par le directeur) : suppression des tables vides Product, StoreBanner et StoreOrderItem, et de la colonne Reel.productId (table Reel reconstruite, likes et commentaires conservés).

### Argent (fusion restaurants et boutiques, étape 5)

- Reversement par mobile money : chaque commerce peut avoir un numéro mobile money (fiche admin, ou « Horaires et réglages » pour le gérant). Dans Finances, un relevé se règle « en espèces » ou « par mobile money » au numéro du commerce, avec la référence de la transaction ; le relevé garde qui l'a noté. Le commerce voit dans ses relevés comment il a été payé.
- Le revenu Zedeka compte les boutiques comme les restaurants : ce sont maintenant des commerces, avec la même commission ou le même abonnement.
- Migration 0061 (additive) : une colonne sur Restaurant (payoutPhone) et quatre sur RestaurantSettlement (payoutMethod, payoutPhone, payoutRef, paidBy).

### Leasing de motos aux livreurs indépendants

- Admin > Leasing motos : contrats des motos louées aux livreurs et conducteurs indépendants validés (une moto à la fois), au jour : moto rechargeable à la maison (1 000 FCFA) ou moto Zedeka (2 000 FCFA), prix par défaut dans Réglages et figé sur le contrat. Paiements mobile money à confirmer, espèces encaissées sur la fiche du contrat, fin du contrat (moto rendue). Bouton « Moto en leasing » sur les livreurs indépendants.
- Appli livreur : carte sur l'accueil et écran « Ma moto » (payé jusqu'au…, montant dû, paiement Flooz ou T-Money avec la référence, historique). Le leasing s'ajoute aux frais d'application.
- Rappels : un par jour au livreur en retard ou à son dernier jour payé ; l'équipe (finances) prévenue à 3 jours de retard. Blocage de la mise en ligne après un nombre de jours réglable (0 par défaut : jamais).
- Revenu du leasing ajouté aux revenus fixes du tableau de bord et du rapport.
- Migration 0060 (additive) : tables LeaseContract et LeasePayment, trois réglages.

### Offres : palier Pro, tarif boutique et parrainage

- Palier Pro des commerces : choix Essentiel ou Pro dans la fiche (Admin > Commerces). Changer de palier applique son prix (Pro : 35 000 FCFA/mois, dans Réglages), sauf prix saisi à la main. La fiche montre les commandes livrées du mois ; au-delà de 300 (réglable), la liste signale « Pro conseillé ». L'espace commerce affiche « Abonnement Zedeka Pro ».
- Tarif boutique : une boutique de l'appli marchand qui a déjà envoyé 20 colis dans le mois paie 800 FCFA la livraison des suivants, jamais plus cher que le prix au km (suppléments de type et de poids en plus). Le prix fixe reste acquis quand le destinataire partage sa position. L'écran « Envoyer » le rappelle. Seuil et prix dans Réglages (seuil 0 : coupé).
- Parrainage : Profil > Parrainage donne un code à partager sur WhatsApp. Un nouveau client entre le code d'un ami avant sa première commande livrée ; à cette livraison, l'ami gagne une livraison offerte. À la caisse, « Utiliser une livraison offerte » retire les frais de livraison (sans code promo, en livraison) ; une commande annulée rend la livraison offerte.
- Migration 0059 (additive) : colonne plan sur Restaurant, quatre réglages, colonnes de parrainage sur Customer, flatRate et referralCredit sur Order.

### Temps réel des commandes

- Les écrans ouverts (suivi client, appli client, espace commerce, appli livreur, marchand, admin) gardent une connexion WebSocket avec l'API (Durable Object « Live »). Dès qu'une commande change (nouvelle, acceptée, prête, livreur attribué ou retiré, récupérée, livrée, annulée), l'écran se met à jour en moins d'une seconde au lieu d'attendre sa relecture (5 à 15 s).
- Le signal ne contient aucune donnée : l'écran relit ses informations par les routes habituelles. Un ticket signé, valable 5 minutes, ouvre la connexion. Les relectures régulières restent en secours si la connexion tombe.
- Pas de migration de base de données (nouvelle classe Durable Object « Live » dans wrangler.jsonc).

### Espace commerce (fusion restaurants et boutiques, étape 4)

- L'espace /restaurant devient « Espace commerce ». Une boutique n'y voit ni le mode caisse ni les tables, mais une page « Bannières » pour gérer elle-même ses images et vidéos ; sa carte s'appelle « Articles » et « En cuisine » devient « En préparation ». Un restaurant garde tout comme avant.
- Connexion du gérant par numéro et code PIN, en plus de l'e-mail et du mot de passe. L'équipe crée le PIN dans la fiche du commerce, le gérant le change dans « Mon compte » (avec son mot de passe ou l'ancien PIN). 5 essais faux bloquent 15 minutes.
- Migration 0056 (additive) : trois colonnes sur Restaurant (pinHash, pinAttempts, pinLockedUntil).

### Côté client (fusion restaurants et boutiques, étape 3)

- La tuile « Boutiques » liste aussi les commerces de type boutique ; ils s'ouvrent sur leur page /r/…, avec le même panier et la même commande que les restaurants. La liste des restaurants ne montre plus que les restaurants.
- Les bannières du commerce s'affichent en haut de sa page ; une image liée à un article ouvre sa fiche.
- Les mots suivent le type : « article » et « boutique » au lieu de « plat » et « restaurant », « En préparation » au lieu de « En cuisine » dans le suivi de commande.
- Pas de migration.

### Type de commerce (fusion restaurants et boutiques, étape 2)

- Un commerce est un restaurant (par défaut) ou une boutique, avec sa catégorie (mode, beauté, épicerie…). L'admin le choisit à la création et dans la fiche ; la page « Restaurants » de l'admin s'appelle maintenant « Commerces ».
- Bannières : jusqu'à 8 images ou vidéos en haut de la page d'un commerce, qui peuvent mener à un article ; gérées dans la fiche du commerce (l'affichage côté client vient à l'étape 3).
- Vérification des nouveaux articles en option : cochée, un article ajouté par le commerce reste masqué et l'équipe est prévenue ; elle le rend disponible après l'avoir regardé.
- Migration 0055 (additive) : trois colonnes sur Restaurant (kind, shopCategory, reviewNewItems) et la table RestaurantBanner.

### Catalogue enrichi (fusion restaurants et boutiques, étape 1)

- Un plat peut avoir jusqu'à 4 photos en plus de sa photo principale ; le client les fait défiler dans la fiche du plat.
- Choix du client sans changement de prix (ex. « Sauce : Arachide, Tomate », « Cuisson ») : jusqu'à 5 questions par plat, une réponse obligatoire pour chacune. La réponse s'affiche partout avec le plat (cuisine, livreur, reçu) et « Commander à nouveau » la reprend.
- Stock facultatif : vide, le plat est illimité ; sinon chaque commande le diminue, jamais sous zéro, et à 0 le plat s'affiche « Épuisé ». Une commande annulée ne remet pas le stock : le gérant le corrige dans la carte.
- Migration 0054 (additive) : trois colonnes sur MenuItem (imageUrls, options, stock).

### Règles et textes remis d'accord avec l'application

- Annulation : une seule règle partout (caisse, colis, politique, conditions). Gratuite pendant le délai des Réglages tant que le repas n'est pas en préparation et le colis pas récupéré ; ensuite le pourcentage des frais de livraison, retenu seulement sur une somme déjà payée. En espèces à la livraison, rien n'est dû, et la commande n'affiche plus de frais qui ne seront jamais payés.
- Conditions générales : plus de « hausse de prix » (un restaurant ne peut que retirer ou remplacer par moins cher, la différence est remboursée) ; client injoignable : les frais de la politique, plus « tous les frais » ; nouvel article 8 pour le Zed, les services à domicile et les boutiques.
- Code de remise : un nom de l'histoire africaine suivi de 2 chiffres, par ex. « NZINGA 42 » (100 noms, autant de codes possibles que les 4 chiffres d'avant). Le livreur peut le taper en minuscules ou sans espace ; les codes à 4 chiffres des courses déjà en route restent valables.
- Code de remise et PIN : le code de remise est nommé « Code de remise à donner au livreur » et rappelle que ce n'est pas le PIN ; le PIN dit que le livreur ne demande que le code de remise.
- Commande prête : « Prête au restaurant » au lieu de « Prête, un livreur arrive » (aucun livreur n'est encore choisi à ce moment) ; côté boutique, « Prête, en attente du livreur ».
- Lien de suivi partagé : point de livraison arrondi à environ 100 m, et seulement avec un code long (les anciens codes courts, faciles à deviner, ne montrent rien).
- Tableau de bord et rapport : le revenu compte aussi les abonnements des boutiques en ligne, la part du jour des plans Zed et les frais d'annulation retenus.
- Marchand : un colis s'annule jusqu'à ce que le livreur l'ait récupéré, comme le dit la politique ; la course est retirée au livreur.
- Facturation par zone : la liste des restaurants prend la même zone que la commande (celle de la position du client d'abord).
- README remis à jour (connexion par PIN, SMS par Didit, inscription des conducteurs Zed, écran Zones, annulation, revenu).

### Annuler soi-même, statuts plus clairs

- Suivi de commande : bouton « Annuler sans frais » avec le temps restant, sur le téléphone ou le compte qui a commandé, pendant l'annulation gratuite et avant la préparation. Le restaurant et l'équipe sont prévenus, la course est retirée au livreur. Ensuite, l'aide WhatsApp prend le relais.
- Mêmes mots pour les étapes dans toutes les applis : « En cuisine » (au lieu de « En préparation ») et « En route » (au lieu de « En livraison »), « Acceptée » sur le suivi.
- Tableau de bord, « À traiter » : alerte si un livreur indépendant est actif alors que sa part par course est à 0 % dans les Réglages.

### Suivi d'une livraison par lien ou par code

- Lien de suivi envoyé à quelqu'un sans l'appli : la page montre maintenant la carte en direct (départ, arrivée, position du livreur) et le prénom du livreur avec sa moto, sans numéro de téléphone, sans messages, sans adresse écrite ni photo. Plus de position une fois la livraison terminée.
- Onglet « Commandes » : champ « Suivre une livraison avec son code » (ex. ZD-ZVKE-7CDX, minuscules et espaces acceptés).

### Messagerie écrite entre le client et le livreur

- Dès que le livreur a accepté la course, le client lui écrit depuis le suivi (« Écrire à Koffi ») et le livreur répond depuis sa course (« Écrire au client »), avec des réponses rapides (« Je suis arrivé », « Je descends »…).
- Messages marqués « Lu », nombre de non lus sur les boutons, notification à chaque message (livreur, et client avec un compte).
- Nouvel écran « Messages » du client : onglets Actifs et Archives. On l'ouvre par l'icône de messagerie en haut de l'accueil, à côté de la cloche (elle remplace le rond du compte, toujours dans l'onglet Profil), par la ligne « Messages » du compte et par le bouton de « Mes commandes » ; pastille rouge des non lus partout.
- Après la livraison ou l'annulation, la conversation reste lisible en lecture seule ; l'équipe la retrouve dans le détail de la commande (admin).
- Un livreur repris sur une course ne lit pas ce qui a été écrit avec le précédent ; les messages sont effacés avec le compte du client.
- Migration additive `0052_messagerie_livreur_client.sql` (table `ChatMessage`).
- WhatsApp direct avec le livreur : sur le suivi, sous « Écrire à … », un bouton « WhatsApp avec … » ouvre WhatsApp sur le numéro du livreur (message ou appel). Donné seulement au compte ou à l'appareil qui a commandé, et seulement de l'acceptation de la course à la livraison ; la page ouverte avec le seul code (lien partagé) ne le montre jamais.
- Même règle pour le bouton d'appel vert de la carte du livreur : il appelle directement le numéro du livreur ; pour un lien partagé, il passe toujours par Zedeka.

### Revue générale : corrections (livreurs, Zed, favoris, finances, rôles)

- Appli du livreur : « Espèces en main » et le compteur de l'accueil font le même calcul que l'admin (avance payée aux restaurants déduite, commandes mobile money où Zedeka doit l'avance comprises).
- Commande en espèces cochée « payé » avant la remise : 0 reçu est enregistré, l'admin ne réclame plus le total au livreur.
- Code promo payé par le restaurant : retenu aussi sur le dépôt et sur ce que le livreur indépendant paie au restaurant.
- Caisse : un retrait encaissé au comptoir passe en espèces (plus de double paiement si le mobile money était prévu).
- Un livreur avec un client Zed accepté ou à bord (ou une alerte Zed en attente) ne reçoit plus de livraison.
- Course Zed réservée : à l'heure, elle n'est confiée au conducteur que s'il est encore disponible ; sinon elle part en recherche.
- Course Zed : une seule alerte part même si l'écran du client et l'appli du conducteur font avancer la course ensemble.
- Retrait réservé pour plus tard : il ne bloque plus les appels Zed ni le rendu de la moto du parc.
- Moto du parc rendue quand le salarié est mis hors ligne automatiquement, ou quand il termine la course après sa fin de service.
- Livreur favori : invitation par numéro quel que soit le format saisi ; colis programmés proposés aux favoris avant les autres ; favoris essayés comptés colis par colis.
- Dispatcheur : remise et case « payé » réservées au directeur, à l'adjoint et à la managerin.

### Boutiques en ligne : corrections après revue

- Vente annulée par l'équipe depuis l'admin : les articles reviennent en stock et le marchand est prévenu.
- L'écran des colis du marchand ne montre plus les ventes de la boutique (ni annulation sans remise en stock, ni numéro du client avant acceptation).
- Prix changé pendant l'achat : la commande est refusée, le panier affiche les nouveaux prix avant une nouvelle confirmation.
- Un produit refusé par l'équipe repasse toujours en vérification, même dans une boutique de confiance.
- Pièce ou IFU et catégorie verrouillées dès la demande de mise en ligne : le marchand passe par Zedeka pour les changer.
- Reversement d'une vente : comme pour les colis, les espèces manquantes à la livraison sont retenues au marchand.
- Stock du marchand : il saisit le stock en main, les articles réservés par les commandes en cours sont comptés à part (plus de stock gonflé après un refus).
- Tableau de bord du marchand : le contre-remboursement du mois ne compte plus les ventes de la boutique.

### Boutiques en ligne (étape 2 : vente)
- Module « Boutiques » ouvrable (« Ouvert ») dans Admin > Services ; il reste coupé par défaut.
- Côté client : rubrique « Boutiques » par catégorie, rangée « Faire du shopping » sur l'accueil, page de la
  boutique (bannières, rayons, fiche produit avec tailles et couleurs), panier d'une seule boutique, livraison à sa
  position, à une adresse enregistrée ou sur la carte, paiement en espèces ou Mobile Money. Prix, stock et choix
  revérifiés par le serveur ; le stock est réservé à la commande et rendu si elle est annulée.
- Côté marchand : « Commandes » avec sonnerie, à accepter dans les 30 min (sinon annulée), « Le paquet est prêt »
  appelle un livreur Zedeka, refus avec un motif pour le client. Ce que la boutique touche (articles moins la part
  Zedeka) arrive sur « Argent » une fois livré.
- Les livreurs ne voient une commande de boutique qu'une fois le paquet prêt. Suivi client avec les étapes de la
  boutique et les articles ; Admin > Commandes filtre « Boutiques » et montre les articles et la part Zedeka.
- Migration 0051 (additive) : colonne `Order.storeSale` et table `StoreOrderItem`.

### Boutiques en ligne (étape 1 : catalogue et validation)
- Nouveau module « Boutiques » dans Admin > Services, coupé par défaut. « Bientôt » ouvre la préparation aux
  marchands et annonce la tuile aux clients ; la vente aux clients arrive à l'étape 2.
- Appli marchand : « Vendre en ligne » avec les produits (photos, prix, stock, rayon, tailles et couleurs), les
  bannières publicitaires en carrousel (images et vidéos, chacune peut ouvrir un produit), l'aperçu de la boutique
  telle que les clients la verront, et la demande de mise en ligne (catégorie, présentation, pièce ou IFU).
- Admin > Marchands > Vente en ligne : boutiques à valider, mise en ligne, refus ou suspension avec un motif montré
  au marchand, catégorie, et facturation comme les restaurants (commission en % ou abonnement mensuel). Les 5
  premiers produits d'une boutique sont vérifiés par l'équipe, les suivants sont publiés directement.

### Navigation
- Écran « Naviguer » dans l'application livreur, sans passer par Google Maps : carte Zedeka plein écran, tracé
  jusqu'au restaurant, au retrait ou au client, position du livreur en direct (flèche orientée), prochaine manœuvre
  (« 300 m, tournez à gauche ») dite à voix haute, temps, distance et heure d'arrivée. Recalcule seul quand le livreur
  quitte l'itinéraire, garde l'écran allumé, et annonce l'arrivée. Disponible sur la course, la course Zed (vers le
  client) et les missions. Google Maps reste en secours sur l'écran. Itinéraires par un service compatible OSRM
  (réseau routier d'OpenStreetMap).
- Serveur d'itinéraires propre à Zedeka, sur Cloudflare comme le reste : OSRM avec la carte du Togo dans Cloudflare
  Containers, démarré à la demande et arrêté après 30 min sans navigation, reconstruit avec la carte à jour à chaque
  déploiement de l'API. Le serveur public de démonstration OSRM ne sert plus qu'en secours.
- Fond de carte propre à Zedeka pour toutes les cartes : la carte du Togo (Protomaps, tirée d'OpenStreetMap) rangée
  dans R2 et servie par l'API, mise à jour chaque mois par le workflow « Carte du Togo ». Tuiles gardées au point de
  présence Cloudflare. Tant qu'elle n'est pas en place (ou avec `NEXT_PUBLIC_MAP_TILES`), les tuiles d'OpenStreetMap.

### Finances
- Forfait (dépôt) Zedeka chez les restaurants : seules les commandes livrées par un livreur salarié de Zedeka sont
  débitées du forfait (prix des plats moins la commission). Avec un livreur indépendant, c'est lui qui paie les plats
  au restaurant sur place : l'application lui affiche le montant au retrait, et Admin > Finances le déduit des
  espèces qu'il remet (ou le lui rembourse si le client a payé en mobile money). Les retraits payés en ligne restent
  débités comme avant.

### Corrections
- Espace restaurant : « Erreur 500 » de temps en temps quand plusieurs écrans chargeaient en même temps (tableau de
  bord, commandes, alarme). Deux requêtes partageaient une même lecture de la base et le Worker arrêtait la seconde.
- Base de données : les gestes faits au même moment ne s'écrasent plus (D1 n'a pas de transactions). Un livreur
  dont la course a été retirée ou a expiré ne peut plus l'accepter quand même ; l'admin ne change plus l'étape d'une
  commande que le restaurant ou le livreur vient de changer ; une commande annulée n'est plus marquée remise ; deux
  caisses ne peuvent plus encaisser deux fois ; deux modifications simultanées d'une commande ne comptent plus deux
  fois le remboursement ; un paiement Zed n'est validé qu'une fois ; une commande envoyée deux fois au même instant
  renvoie la première au lieu d'une « Erreur 500 ».

### Rapidité
- Vitesse réelle des téléphones (Core Web Vitals, sans donnée personnelle) dans Admin > Santé, et mesure
  « téléphone lent » du site en ligne chaque matin (onglet Actions).
- Accueil et carte des restaurants gardés 20 s en mémoire par l'API (vidé à chaque modification), notes indexées.
- Délais maximum sur Firebase, Web Push, Didit et Cloudflare Access ; plus de lectures ni de recherches en double.
- Admin > Commandes par pages de 50 ; historique sans compte en un seul appel.
- Photos en WebP (environ 30 % plus légères), squelettes des pages serveur, gestes instantanés côté restaurant.

### En un geste
- Restaurant : l'alarme de nouvelle commande montre la commande (plats, montant, livraison ou table) et l'accepte
  d'un geste, « Accepter · 15 min » ; « Voir le détail ou refuser » ouvre la fiche. Accepter met toujours la commande
  en cuisine (plus d'étape « Lancer la préparation »), 15 min proposées par défaut.
- Restaurant : « Prête » prévient aussi le livreur déjà affecté ; le bouton devient « Livreur prévenu · relancer ».
  Quand le temps annoncé est dépassé, un bip et un bouton vert « C'est prêt ? Touchez ici » le rappellent.
- Client connecté avec une adresse enregistrée : la caisse s'ouvre directement sur le récapitulatif (« Modifier »
  sur chaque ligne). Le dernier moyen de paiement est repris, et « Commander à nouveau » mène droit à la caisse.
- Livreur : à la remise, le montant exact est proposé d'office ; « Autre montant ? » ouvre le champ.

### Restaurants
- Sonnerie de table : depuis le QR code de sa table, le client appelle le serveur, demande l'addition (espèces ou
  mobile money) ou écrit une demande. L'espace restaurant (mode caisse compris) affiche un bandeau « Table 7 » et
  sonne, avec une notification push, jusqu'à « J'arrive » ; le client voit que le serveur arrive, puis « Fait »
  ferme l'appel. Relance au bout de 2 min sans réponse, un appel par table, nouvelle sonnerie après 30 s,
  fermeture automatique après 15 min. Interrupteur et temps moyen de réponse sur la page Tables et QR codes.

### Livreurs et prestataires
- Missions de service : les demandes des services de son profil, accepter (le premier gagne), en route, sur place,
  terminer avec les achats, le gaz ou les pièces payés ; « Je ne peux plus venir » renvoie la demande aux autres.

### Admin
- Demandes de service : suivi, attribution ou réattribution à un prestataire, annulation avec raison ; services de
  chaque livreur (il reçoit les demandes de ces services). Page Services : tarif de chaque service (base + unité).

### API
- Demandes de service : 3 en cours au plus par client, 2 par minute et 10 par jour, créneau de 7 h à 19 h dans les
  14 jours, prix calculé côté serveur, 3 missions en cours au plus par prestataire, prise de mission atomique.
  Migration 0037 (ajouts seulement).

### Clients (applis et web)
- Cinq services à la demande sous le bouton Services : Courses pour moi (liste et budget), Gaz et eau (bouteille
  6 ou 12 kg, bidons), Lessive (sacs, repassage, créneau), Ménage (maison ou bureau, heures, créneau) et Dépannage
  (plomberie, électricité, autre, créneau). Formulaire avec estimation du prix, suivi en cinq étapes (envoyée,
  acceptée, en route, en cours, terminée), numéro du prestataire pendant la mission, total à payer, note, annulation.
  Volet « Services » dans Mes commandes.
- Le bouton du milieu devient « Services » (carré aux coins arrondis) : livraison et transport en haut (colis, course
  Zed), puis les autres services (courses, gaz et eau, lessive, ménage, dépannage) quand l'admin les annonce
  (« Bientôt », non cliquables tant qu'ils ne sont pas prêts). Aucun module visible : la barre garde quatre onglets.
- Recherche : trouve aussi les services (« linge » → Lessive, « moto » → Course Zed).
- Colis coupé dans l'admin : la page /colis l'indique et l'API refuse les nouveaux colis.
- Bouton Zed toujours au centre de la barre : il ouvre « Envoyer un colis » ou « Une course pour moi ».
- Accueil réservé aux restaurants (les cases Repas et Colis disparaissent).
- Page Zed en deux volets glissables : Colis et Course Zed.
- Mes commandes en trois volets glissables : Repas, Colis et Courses Zed (historique des courses).
- Suivi : détail complet de la livraison (expéditeur, destinataire, position, type, poids, taille, note, qui paie,
  plaque du livreur), visible par qui a commandé ; on glisse d'une commande en cours à l'autre.
- Course Zed : le bouton « Appeler un Zed » reste visible au-dessus de la barre, sans défiler.
- Zed : destination facultative (« Je vais à »), montrée au conducteur avant d'accepter.
- Sans réseau : l'accueil, les menus des restaurants déjà ouverts, Colis, Zed, Mes commandes et le suivi restent
  affichés depuis le téléphone (dernière version reçue), avec un bandeau « Hors ligne ». Rien de personnel n'est
  gardé par le service worker ; une page jamais ouverte affiche « Pas de réseau ».

### Livreurs et conducteurs Zed
- Appel et course Zed : destination du client affichée.
- Fin de course : prix convenu en un geste (300, 400, 500, 700 F) ou autre montant.
- Accueil : date de fin du plan Zed et nombre de courses Zed du jour.

### Restaurants et administration
- Connexion perdue : les pages gardent ce qu'elles montraient (copie sur l'appareil, effacée à la
  déconnexion), avec l'heure de la dernière mise à jour, et se rechargent seules au retour du réseau.
- Admin : nouvelle page « Services » (directeur ; l'adjoint en lecture) : chaque module du bouton du milieu se règle
  seul (Ouvert, Bientôt, Caché) et dans l'ordre voulu. La course Zed suit le réglage « Mode Zed ». Un service pas
  encore construit ne peut pas être ouvert. API : /api/services servie depuis un cache en mémoire (30 s) avec ETag
  (304 sans corps) ; l'appli affiche aussitôt la dernière liste gardée sur le téléphone.
- Admin : nouvelle page « Santé » (directeur et adjoint) : temps de réponse du serveur et de la base, activité
  du jour, dernière activité de chaque appli, livreurs sans signal et commandes ouvertes depuis plus de 1 h 30.

### Marchands e-commerce (nouvelle appli)
- Appli marchand `/marchand` (et APK « Zedeka Marchand », `com.zedeka.marchand`) pour les boutiques en ligne qui
  envoient surtout des colis. Même compte que l'appli client (numéro ou e-mail et PIN), avec un profil boutique.
- Envoi groupé : jusqu'à 50 colis d'un coup, saisis un par un ou collés depuis un tableur ou WhatsApp
  (« Nom ; Téléphone ; Adresse ; Montant ; Réf »), prix ligne par ligne avant de valider.
- Contre-remboursement : le livreur encaisse le prix des articles chez le client ; la livraison est payée par la
  boutique (retenue sur le reversement) ou par le client. Le livreur voit simplement le montant à encaisser.
- Pour chaque client : message WhatsApp prêt à envoyer avec le lien de position (24 h) ou le lien de suivi.
- Ramassage habituel (jours et heure) et bouton « Venez ramasser maintenant » qui prévient l'équipe.
- Argent : solde à recevoir, colis pas encore reversés, historique des reversements.
- Admin : page « Marchands » (boutiques, ramassages demandés, solde, suspendre, reverser).

### Base de données
- Migration additive `0030_destination_zed.sql` : colonne `destination` des courses Zed.
- Migration additive `0033_marchands.sql` : tables `Merchant` et `MerchantPayout`, colonnes `merchantId`,
  `codAmount`, `merchantRef` et `merchantPayoutId` des commandes.

## 1.0.0 (4 novembre 2026)

Première version figée de Zedeka : tout ce qui est en ligne sur `zedeka.poinderecharge.com` au 4 novembre 2026
(jusqu'à la PR #72). Branche de conservation : `release/1.0`, étiquette : `v1.0.0`.

### Clients
- Commande de repas en 3 étapes : recherche, catégories, filtres, panier, caisse avec point de livraison sur la carte.
- Envoi de colis en 3 étapes : types de colis, prix à la distance, position du destinataire par lien partagé,
  paiement par l'expéditeur ou le destinataire.
- Mode Zed : moto-taxi à la demande, bouton flottant dans la barre client.
- Commande à table avec QR code numéroté.
- Connexion par code PIN avec le téléphone ou l'e-mail, codes envoyés par SMS (Didit).
- Suivi des commandes quasi instantané, notifications (application et navigateur), clôture de la livraison
  et notes du livreur et du restaurant.
- Horaires d'ouverture et prochaine ouverture affichés, bannière publicitaire en carrousel sur l'accueil.
- Interface façon Apple, en français et en anglais.

### Restaurants
- Espace restaurant : commandes, carte avec photos des plats et logo envoyés depuis l'appareil.
- Équipe : caissières et manageuses ; mode caisse avec trois affichages.
- Abonnement fixe des commerces partenaires, retraits payés au comptoir.

### Livreurs
- Inscription et connexion par numéro ou e-mail et code PIN.
- Étapes une par une : ramassage puis livraison, livreur visible par le client après acceptation.

### Administration
- Centre de notifications pour toute l'équipe, compteurs d'activité, rôles Managerin et Administrateur adjoint.
- Attribution automatique, appel et WhatsApp, gestion des restaurants, livreurs, zones, horaires et publicités.
- Livraison au km ou par zone au choix dans les réglages.

### Applications Android
- Quatre applications Capacitor : client, livreur, restaurant et admin (APK de test et .aab pour le Play Store).

### Technique, sécurité et conformité
- Hébergement Cloudflare (Workers, base D1, fichiers R2), déploiement automatique depuis la branche principale.
- Sécurité : limites de débit, codes à usage unique, protections SSRF et CSP, accès admin derrière Cloudflare Access.
- Conformité Togo : mentions légales, CGU/CGV, confidentialité, cookies, consentement, suppression des comptes
  et des données.
- Rapidité : fichiers gardés en cache, accueil instantané, vignettes des photos, index de la base D1.
- Tests de bout en bout avec Playwright.
