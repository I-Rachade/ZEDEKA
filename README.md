# Zedeka

Livraison de colis et commande de repas à Lomé. « Zedeka » veut dire « en même temps » :
vous commandez, et le livreur est déjà en route.

## Structure

- `backend/` : API REST (Express, Prisma) sur un Worker Cloudflare (`zedeka-api`), base D1 `zedeka-db`,
  fichiers dans R2 `zedeka-media`, tâches planifiées par cron.
- `frontend/` : site web (Next.js, TypeScript, Tailwind) sur un Worker Cloudflare via OpenNext (`zedeka-web`),
  en français et pensé pour mobile, sur `zedeka.poinderecharge.com`. Il passe `/api/*` à l'API par une
  liaison de service.
- `mobile/` : applications Android et iOS (coques Capacitor autour du site), voir [mobile/README.md](mobile/README.md).

Mise en ligne : [DEPLOIEMENT.md](DEPLOIEMENT.md).

## Côté clients

### Application client (`/app`, installable sur l'écran d'accueil)

- **Accueil** : adresse ou zone de livraison, accès Repas et Colis, commande en cours, restaurants
  (ouverts d'abord, frais de la zone, délai, minimum).
- **Repas** : recherche sur les noms de restaurants et de plats (sans tenir compte des accents), catégories en
  pastilles, filtres « Ouvert maintenant » et « Livraison gratuite », tri « Près de moi » et « Les plus rapides ».
  Chaque carte montre le délai, la distance (si la position est connue) et un badge « Fermé » avec la raison.
- **Courses du quotidien** (`/app/courses`, module « Courses du quotidien » de la page Services, coupé par défaut) :
  supermarchés, pharmacies, gaz et eau et épiceries parmi les boutiques vérifiées (nouvelles catégories de boutique
  Supermarché, Pharmacie, Gaz et eau), plus les raccourcis « Courses pour moi » et « Gaz et eau » quand ces demandes
  sont ouvertes. Les boutiques ne vendent que si le module Boutiques est ouvert.
- **Repas planifiés et formule cantine** (`/r/<slug>/planifier`, bouton « Planifier pour plus tard » sous le panier,
  compte requis) : un repas à une heure choisie (1 h 30 à 7 jours à l'avance), ou une formule cantine (mêmes plats
  les jours choisis, à heure fixe, 1 à 4 semaines). La commande part au restaurant 60 min avant chaque livraison,
  aux prix du jour, paiement en espèces ; restaurant fermé ou plat épuisé : livraison sautée et client prévenu.
  Suivi, pause et annulation dans **Profil > Repas planifiés** (`/app/repas-planifies`), liste dans l'admin
  (**Repas planifiés**).
- **Commandes d'entreprise** : l'équipe crée les comptes entreprise (bureaux, écoles) dans l'admin (**Entreprises**)
  avec les numéros de leurs membres et un plafond mensuel facultatif. Un membre connecté coche « Facturer à
  l'entreprise » à la caisse : le livreur n'encaisse rien, la commande va sur la facture du mois (commandes livrées),
  imprimable et marquée payée dans la fiche de l'entreprise. **Commande groupée** (`/r/<slug>/groupe`) : l'organisateur
  crée un lien `/groupe/<code>` à partager, chacun ajoute ses plats avec son prénom (sans compte), puis l'organisateur
  envoie une seule commande livrée au même endroit, avec « qui a pris quoi » dans la note du restaurant, payée en
  espèces ou facturée à l'entreprise.
- **Nouveautés** (onglet à la place de « Recherche », la recherche reste dans la barre de l'accueil) : courtes vidéos
  verticales (5 à 7 s) des produits, qui défilent en plein écran. Le client aime (ou double toucher), commente et
  « Commander » ouvre directement la fiche du plat ou du produit relié. L'équipe les publie et modère les
  commentaires dans l'admin (Nouveautés).
- **Commandes** : repas et colis, en cours ou passées, suivi et « Commander à nouveau ».
- **Messages** : conversation écrite avec le livreur, ouverte dès qu'il accepte la course (depuis le suivi, compte ou
  téléphone qui a commandé), puis archivée en lecture seule ; onglets Actifs et Archives, lisible par l'équipe dans l'admin.
- **Profil** : compte par numéro (ou e-mail) et code PIN à 4 chiffres. Le code à 6 chiffres (SMS ou e-mail, valable
  10 min, 5 essais, 1 envoi par minute et 5 par heure) ne sert qu'à l'inscription et au PIN oublié. Adresses enregistrées (quartier, repère obligatoire, position facultative, zone devinée du quartier),
  déconnexion, suppression du compte, aide, annulation, conditions et confidentialité.
- Le panier reste sur le téléphone (un seul restaurant à la fois) ; nom, numéro et adresse sont pré-remplis.
  Les commandes passées sans compte sont rattachées au compte à la connexion (même numéro).
- Hors ligne : bandeau d'alerte et page de secours ; après la première commande, proposition d'ajouter
  Zedeka à l'écran d'accueil.
- **Envoi des codes** : par SMS via Didit (secret `DIDIT_API_KEY`), ou par e-mail. Avec `OTP_DEV_CODES=true`
  (par défaut hors production) le code s'affiche à l'écran ; sans fournisseur, la connexion par code est
  indisponible et la commande sans compte reste possible.

### Pages publiques

- `/r/<slug>` : carte d'un restaurant (le QR code pointe dessus) : en-tête avec délai, minimum, distance et
  ouvert ou fermé, onglets de catégories qui suivent le défilement, fiche de plat (taille obligatoire, suppléments
  facultatifs, quantité, total en direct), panier à droite sur ordinateur et barre en bas sur téléphone.
- `/r/<slug>/commande` : caisse. Sans session, choix entre se connecter et continuer sans compte ; livraison ou
  à emporter, adresse, contact, paiement, récapitulatif avec sous-total, livraison et total, bouton fixe.
  Une seule variante (taille ou formule) par plat ; plusieurs groupes de choix restent à faire.
- `/colis` : en deux étapes. Une fenêtre demande le type de colis, la classe de poids et la taille ; puis
  expéditeur et destinataire côte à côte, le colis rappelé en haut avec un crayon pour le modifier.
- `/borne/<lien>` : borne de commande posée dans le restaurant (lien créé dans **Tables et QR codes**). Le client
  commande seul, sur place ou à emporter, paie au comptoir et reçoit un numéro d'appel du jour ; la borne revient à la
  carte après 30 s. Aucun lien vers le reste du site, rien n'est gardé sur la tablette.
- `/suivi` : suivi sans compte avec le code et le numéro utilisé (client ou destinataire), plus les commandes
  passées sur l'appareil.
- `/commande/<code>` : suivi de la commande.
  Ouvert avec le seul code (lien partagé), il ne montre que la carte (point de livraison arrondi à environ 100 m)
  et le livreur, sans téléphone ni adresse, et seulement avec un code long (`ZD-XXXX-XXXX`).
- Pas d'inscription en ligne pour les commerces ni les livreurs de livraison : leurs comptes sont créés par
  l'équipe dans l'admin (Restaurants, Livreurs). Seuls les conducteurs Zed s'inscrivent eux-mêmes (photo et
  pièce d'identité, dossier validé dans l'admin). Les anciens liens `/devenir-partenaire` et `/devenir-livreur` mènent à la
  connexion de l'espace restaurant et de l'application livreur.

Quand le restaurant est fermé (fermeture temporaire ou hors horaires), la carte reste visible mais la
commande est bloquée ; elle l'est aussi sous le montant minimum du restaurant.

L'API recalcule toujours les prix, enregistre la commande et renvoie un lien WhatsApp pré-rempli vers
le numéro de Zedeka.

## Espace admin (équipe Zedeka)

`/admin`, après connexion. Chaque membre de l'équipe a son compte (adresse e-mail et mot de passe, créé dans
**Équipe**) ; le mot de passe `ADMIN_PASSWORD` reste valable seul et ouvre l'admin en directeur des opérations.

- **Directeur** : tout l'admin.
- **Dispatcheur** : tableau de bord sans montants, répartition, commandes, colis et disponibilité des livreurs.
  Pas de finances, rapport, réglages, restaurants, zones, candidatures ni équipe ; il ne voit ni ne change les
  salaires. Un compte désactivé perd l'accès tout de suite.
- Chaque course attribuée garde le nom de qui l'a attribuée (« attribuée par Koffi » dans la répartition).
- **Notifications** (cloche en haut, pour tous les rôles) : fil des événements des 30 derniers jours (nouvelles
  commandes et colis, étapes et ouverture/fermeture des restaurants, courses acceptées, refusées ou livrées, problèmes
  des livreurs, candidatures, écarts d'espèces), filtrable par catégorie, avec le nombre de non lues. Page ouverte :
  bandeau dans le coin et bip. Admin en arrière-plan ou fermé : pop-up du système (Web Push, à activer dans les
  réglages de la cloche, par navigateur). Chaque membre coupe les catégories qu'il ne veut pas (sans pop-up ni son).
  Le rôle décide des catégories reçues (`notificationCategoriesFor` dans `backend/src/team.ts`) : le directeur reçoit
  tout, le dispatcheur ni candidatures ni finances, et un nouveau rôle reçoit commandes, restaurants et livreurs.

- **Tableau de bord** : courses et revenu Zedeka du jour face au seuil de 13 500 FCFA, candidatures en attente.
- **Répartition** : commandes à affecter et en cours, livreurs en ligne, affectation en un clic.
- **Commandes** : onglets par statut, filtres (dates, repas ou colis, livraison ou à emporter), recherche,
  export CSV, fiche détaillée avec remise, supplément, paiement, annulation motivée et facture imprimable.
- **Position obligatoire des restaurants** : à la création, l'admin place le restaurant sur la carte (recherche ou lien
  Google Maps) ou demande la position au gérant par un lien (valable 7 jours, à envoyer sur WhatsApp). En attendant,
  le restaurant est masqué aux clients ; un restaurant sans position ne peut pas être rendu visible, et une position
  ne s'efface pas (on la déplace). Les candidatures validées sans position donnent un restaurant masqué.
- **Restaurants** : zone, délais, logo, position, abonnement mensuel (commission à 0 par défaut), carte avec photos, variantes et suppléments, QR code,
  identifiants de l'espace restaurant.
- **Candidatures** : demandes des commerces avec pièces jointes ; la validation crée le restaurant (abonnement au
  prix affiché lors de la candidature, sans commission, identifiants choisis à l'inscription), le refus demande un motif.
- **Livreurs** : validation des candidatures, zone, véhicule, en ligne ou non, et statut **Salarié Zedeka** (salaire
  mensuel) ou **Indépendant** (part par course, réglée dans Réglages). Une course attribuée à un salarié est
  acceptée d'office : pas d'offre à accepter ni de refus, et pas de part par course à la livraison.
- **Équipe** : comptes des membres (directeur ou dispatcheur), mot de passe, désactivation.
- **Zones** : centre et prix fixe de chaque zone. Le prix de la zone ne sert que si Réglages facture les repas ou
  les colis « par zone » ; sinon le tarif au km des Réglages s'applique.
- **Colis** : catégories avec supplément fixe et prix au kg.
- **Finances** : espèces à récupérer auprès des livreurs, relevés et reversements aux restaurants, et **dépôts chez les
  restaurants** : Zedeka laisse une somme (25 000 FCFA par défaut, dans Réglages) ; à chaque repas livré et payé à Zedeka,
  le restaurant se paie les plats dessus au lieu d'attendre un relevé. Solde, mouvements, recharge ou correction (motif),
  alerte « dépôt bas » à l'équipe et au restaurant sous le seuil (5 000 FCFA par défaut). Un retrait payé au comptoir
  n'y touche pas et n'est jamais dû par Zedeka : le restaurant a encaissé.
- **Rapport** et **Réglages** (part du livreur, règles d'annulation).
- **Annulation** (`cancellationFee` dans `backend/src/delivery.ts`) : gratuite pendant le délai des Réglages tant que
  le repas n'est pas en préparation et le colis pas récupéré ; ensuite un pourcentage des frais de livraison, retenu
  seulement sur une somme déjà payée (mobile money, espèces déjà remises). En espèces à la livraison, rien n'est dû.
  Un refus du restaurant ne coûte jamais rien au client.

## Espace restaurant (gérant)

`/restaurant`, avec l'e-mail et le mot de passe créés par l'admin (section « Accès restaurant ») :

- **Tableau de bord** : nouvelles commandes, en cuisine, prêtes, ventes du jour et des 7 jours, montant net pour le restaurant.
- **Commandes** : onglets par statut avec compteurs, recherche, impression. Fiche : accepter avec un temps de
  préparation (15 min par défaut, la commande passe en cuisine) ou refuser avec un motif, signaler « prête » (le
  livreur affecté est prévenu dans le même geste ; bip et bouton vert quand le temps annoncé est dépassé). Une commande repas n'apparaît dans
  la répartition qu'une fois prête.
- **Alarme** : à chaque nouvelle commande, écran plein avec la commande et « Accepter · 15 min », sonnerie en boucle jusqu'à la réponse (vérification toutes
  les 20 secondes, écran maintenu allumé), plus une notification Web Push si les alertes sont activées. Sans réponse
  après 3 minutes, l'admin est alerté dans la répartition et le restaurant reçoit un SMS.
- **Ouvert / Fermé** dans l'en-tête : fermer 30 minutes, 1 heure, jusqu'au lendemain 6 h ou jusqu'à réouverture.
- **Modifier une commande** avant « prête » : retirer un article, baisser une quantité, remplacer par un plat de prix
  égal ou inférieur, avec un motif. Le total est recalculé par le serveur, le client voit la modification sur son
  suivi et l'écart payé en mobile money est noté à rembourser.
- **Carte** : plats, photos, variantes, suppléments, épuisé ou disponible.
- **Réservations** (`/restaurant/reservations`, caissière comprise) : réservations de table notées par l'équipe, liste par
  jour, client arrivé, pas venu ou annulée ; une table n'est pas réservée deux fois à moins de 2 heures d'écart.
- **Modules en option**, allumés par l'équipe dans la fiche du commerce (éteints par défaut) : commande ou vente
  comptoir, borne, réservations, avis clients. Éteint, le module n'apparaît pas et ses routes répondent 403.
- **Avis clients** (`/restaurant/avis`, sans la caissière) : lien de la tablette d'avis `/avis/<lien>` (créer, copier,
  changer, arrêter), moyennes des 7 et 30 derniers jours et derniers commentaires. Les avis restent privés.
- **Commande comptoir** (`/restaurant/caisse/nouvelle`, caissière comprise) : saisir la commande d'un client présent,
  sur place (table facultative) ou à emporter ; elle part en cuisine déjà acceptée, encaissée tout de suite ou plus tard.
- **Horaires et réglages** : fermeture temporaire, horaires par jour (créneaux de nuit possibles), montant minimum,
  délais, téléphone, adresse, logo.
- **Relevés** : montant dû par Zedeka pour les commandes livrées et historique des versements.
- **Mon compte** : alertes sur cet appareil avec test, changement de mot de passe, installation de l'application,
  déconnexion de tous les appareils. « Mot de passe oublié ? » envoie un code par SMS au numéro du compte.
- **Équipe** : le gérant ajoute des caissières et des manageuses, chacune avec son e-mail et son mot de passe
  (modifier, désactiver, supprimer ; un compte désactivé est déconnecté tout de suite).
  - *Caissière* : commandes qui arrivent, en cuisine et prêtes ; accepter, refuser, prête, remise ou servie ;
    **Encaisser** une commande à emporter ou sur place payée en espèces (son nom et l'heure restent sur la
    commande) ; **Prévenir le livreur** (prête dans quelques minutes, prête, on vous attend, ou message libre).
    Ni tableau de bord, ni carte, ni tables, ni réglages, ni relevés, ni équipe.
  - *Manageuse* : tout comme le gérant, et elle gère les caissières. Le numéro, l'adresse et le logo du restaurant,
    le mot de passe du gérant et les comptes des autres manageuses restent au gérant.

`/restaurant` s'installe comme application (manifeste propre).

Comptes de démonstration après `npm run db:seed` : `chez-tante-ama@demo.zedeka.tg` et
`le-maquis-du-port@demo.zedeka.tg`, mot de passe `zedeka-demo`.

Statuts d'une commande repas : Nouvelle → Acceptée → En préparation → Prête → En livraison → Livrée (ou Annulée).

Revenu Zedeka d'une course = frais de livraison + supplément + commission − remise − part du livreur. S'y ajoutent
les frais d'annulation retenus.
Les commerces paient un abonnement fixe (prix dans Réglages, sans commission) : le tableau de bord, le rapport et le
seuil de rentabilité ajoutent chaque jour 1/30 des abonnements des restaurants et des boutiques en ligne actifs, et la
part du jour des plans Zed en cours (montant ÷ nombre de jours du plan).
Les salaires des livreurs salariés actifs sont comptés de la même façon (1/30 par jour) et montrés à part :
« revenu après salaires » dans le tableau de bord et le rapport ; le seuil reste comparé au revenu.
En production, `ADMIN_SECRET` doit être une longue chaîne aléatoire et l'admin passe derrière Cloudflare Access
(voir DEPLOIEMENT.md). Les notifications Web Push demandent `VAPID_PUBLIC_KEY` et `VAPID_PRIVATE_KEY`
(`npx web-push generate-vapid-keys`) ; sans elles, aucune notification n'est envoyée. Les SMS (codes, relances) ne partent qu'une fois un
fournisseur branché ; en attendant, ils sont écrits dans le journal de l'API.

## Application livreur (`/livreur`, installable sur le téléphone)

- **Connexion** par le numéro (ou l'e-mail) et un code PIN ; code SMS ou e-mail seulement pour un PIN oublié ou un
  premier PIN. Seuls les livreurs validés et actifs entrent ; un
  candidat voit où en est sa candidature (`/livreur/candidature`).
- **En ligne / hors ligne**. Sans signe de vie de l'application pendant 30 minutes, le livreur passe hors ligne.
- **Course proposée** : quand la répartition affecte une commande, alarme plein écran avec sonnerie (et Web Push).
  Le livreur accepte ou refuse avec une raison dans les 60 secondes ; sans réponse, la course revient « à affecter ».
  La répartition voit « Envoyée », « Acceptée », « Refusée » ou « pas de réponse ».
- **Déroulé** : ramassage (adresse, appel, itinéraire, articles à vérifier), puis livraison, chaque étape validée
  en glissant un bouton. Sans réseau, l'étape est gardée sur le téléphone avec son heure et envoyée au retour.
- **Espèces** : à la remise, le livreur confirme le montant reçu ; un écart demande une raison et alerte l'admin.
  « Espèces en main » liste ce qui reste à remettre à Zedeka.
- **Gains** du jour, de la semaine et du mois (part du livreur sur les frais de livraison). Un salarié voit
  « Mon activité » : son salaire mensuel et le nombre de courses, sans montant par course.
- **Livreur salarié** : pas d'alarme d'offre ; la course attribuée arrive directement dans « Courses en cours » avec
  un bandeau « Course attribuée par le dispatch » (et une notification qui sonne).
- **Un problème ?** : client injoignable, adresse introuvable, accident… L'alerte apparaît en rouge dans la
  répartition, avec la position du livreur.
- **Position** envoyée toutes les 30 secondes pendant une course (écran maintenu allumé) ; la répartition affiche
  la dernière position et « vu il y a … ».
- **Profil** en lecture seule, numéro de la répartition (`ZEDEKA_WHATSAPP`), alertes, installation, déconnexion.

## Application marchand (`/marchand`, boutiques e-commerce)

Pour les boutiques en ligne qui envoient surtout des colis. Le marchand se connecte avec un compte client
(numéro ou e-mail et PIN) et y ajoute sa boutique : nom, téléphone, point de ramassage (adresse et position sur
la carte, pour le prix au km), ramassage habituel (jours et heure) et numéro mobile money pour les reversements.

- **Accueil** : solde à recevoir, colis du jour, en cours et livrés ce mois, colis à ramasser avec le bouton
  « Venez ramasser maintenant » (prévient l'équipe, une fois toutes les 10 min au plus).
- **Envoyer** : un ou plusieurs colis (50 au plus), saisis ou collés depuis un tableur ou WhatsApp
  (`Nom ; Téléphone ; Adresse ; Montant ; Réf`). Pour chaque client : où livrer (lien de position envoyé au client,
  adresse écrite ou point sur la carte), montant à encaisser (0 si payé en ligne), qui paie la livraison, n° de
  commande de la boutique, type et poids. Le prix s'affiche ligne par ligne (`POST /api/marchand/parcels/quote`).
  Après l'envoi, un message WhatsApp prêt à partir pour chaque client (lien de position ou de suivi).
- **Colis** : en cours, terminés, recherche ; détail avec étapes, livreur, code de remise, annulation tant
  que le colis n'est pas récupéré (la course est retirée au livreur).
- **Argent** : solde, colis livrés pas encore reversés, reversements.

Ce sont des commandes `PARCEL` ordinaires (même prix, même répartition, même appli livreur). Le livreur encaisse le
total : les articles, plus la livraison quand le client la paie. Zedeka reverse au marchand les espèces reçues
moins la livraison (frais moins remise) ; un solde négatif veut dire que la boutique doit les frais. L'admin
(page « Marchands ») voit les boutiques, les ramassages demandés et le solde, suspend une boutique, et enregistre
les reversements (directeur).

## Cadre légal (Togo)

Textes en français (langue officielle ; en anglais une note le précise, sauf la page de remboursement, traduite) :
`/mentions-legales`, `/conditions`, `/confidentialite`, `/remboursement`, `/cookies`, `/suppression-donnees`,
`/conditions-partenaires`, `/conditions-livreurs`, liés en pied de page du site et dans le profil de l'appli.

- **Identité de l'exploitant** : `frontend/src/lib/legal.ts`. Les valeurs entre crochets (dénomination, forme,
  capital, RCCM, NIF, siège, gérant, e-mail, téléphone, récépissé IPDCP) sont à remplir avant le lancement.
- **Consentement** : case « J'accepte les conditions… », jamais pré-cochée, à la commande,
  au colis, à l'inscription et à la candidature livreur. L'API refuse commande, colis et candidature sans
  `acceptTerms: true` et garde l'heure dans `termsAcceptedAt` (migration `0015_consentement.sql`). Les frais
  d'annulation sont rappelés sous la case, avant la commande.
- **Cookies** : uniquement des éléments nécessaires (langue, session, panier), aucun traceur ni outil d'audience ;
  un bandeau d'information s'affiche une fois (`zedeka.cookieNotice`).
- **Conservation** (`backend/src/retention.ts`, chaque heure par le cron) : codes de connexion 24 h, positions des
  livreurs 90 jours, candidatures refusées un an (fichiers R2 compris). Les commandes restent 10 ans (OHADA).
- **Suppression** : bouton dans le profil client ; pour les autres (livreurs, partenaires, destinataires),
  `/suppression-donnees` prépare la demande à envoyer par WhatsApp ou par e-mail. Adresse à donner aux stores.
- **E-mails** : seulement des codes ; chaque e-mail dit qu'il n'y a pas de publicité et comment ne plus en recevoir.
- **Accessibilité** : contraste AA (gris `stone-400`/`500`/`600` assombris), contour de focus au clavier, lien
  « Aller au contenu », fenêtres qui gardent le focus (`components/DialogBox.tsx`), textes alternatifs.

## Langues (français et anglais)

Tout le site est en français par défaut, avec l'anglais au choix (bouton FR / EN dans les en-têtes, et dans le
profil des applications client et livreur). Le choix est gardé un an dans le cookie `lang`.

- Le texte reste écrit en français dans le code : `t("Texte français")` (composants, `useT()`), `getT()` (pages
  rendues côté serveur) ou `tr()` (code hors composant) renvoie la version anglaise si elle existe.
- Les traductions anglaises sont dans `frontend/src/lib/i18n/en/` (un fichier par espace : site, appli, admin,
  restaurant, livreur). Une phrase sans traduction s'affiche en français.
- `npm run i18n` (dans `frontend/`) liste les phrases appelées sans traduction et les textes français oubliés.
- L'API traduit ses messages (erreurs, raisons de fermeture, formule partenaire) d'après le même cookie
  (`backend/src/i18n.ts`). Le SMS de code de mot de passe part dans la langue de la personne. Les notifications
  à l'équipe, le message WhatsApp de commande et les relances SMS automatiques restent en français.

## Démarrer en local

Prérequis : Node.js 20+ (la base D1 locale est créée par wrangler, rien d'autre à installer).

```bash
# Backend
cd backend
cp .dev.vars.example .dev.vars   # adapter ZEDEKA_WHATSAPP et ADMIN_PASSWORD
npm install
npm run db:migrate:local         # crée les tables dans la base D1 locale
npm run db:seed                  # restaurants, zones et catégories de colis de démonstration
npm run dev                      # http://localhost:8787

# Frontend (autre terminal)
cd frontend
npm install
npm run dev                      # http://localhost:3000/r/chez-tante-ama
```

Tests de l'API : `cd backend && npm test`. Tests de bout en bout (site et API ensemble, dans un navigateur) : `cd e2e && npm test`, voir
[e2e/README.md](e2e/README.md). Une modification de `prisma/schema.prisma` se reporte dans une
nouvelle migration SQL de `backend/migrations/` (`npx prisma migrate diff`).

## Endpoints

| Méthode | Chemin                     | Rôle                                   |
| ------- | -------------------------- | -------------------------------------- |
| GET     | `/api/zones`               | Zones de livraison et tarifs           |
| GET     | `/api/restaurants/:slug`   | Restaurant et carte disponible         |
| GET     | `/api/parcel-categories`   | Catégories de colis et suppléments     |
| POST    | `/api/orders`              | Créer une commande repas, renvoie le lien WhatsApp |
| POST    | `/api/parcels`             | Créer une commande colis               |
| GET     | `/api/orders/:code`        | Suivi d'une commande                   |
| POST    | `/api/track`               | Retrouver une commande ou un colis par code et numéro |
| GET     | `/api/restaurants?zoneId=&q=` | Restaurants pour l'application, avec recherche |
| GET     | `/api/policies`            | Règles d'annulation et WhatsApp de Zedeka |
| POST    | `/api/customer/otp/request` | Demander un code de connexion         |
| POST    | `/api/customer/otp/verify` | Vérifier le code, renvoie un jeton client (30 jours) |
| *       | `/api/customer/...`        | Profil, adresses, historique, suppression du compte (jeton client) |
| *       | `/api/marchand/...`        | Appli marchand : boutique, envois groupés, devis, colis, ramassage, reversements (jeton client) |
| POST    | `/api/admin/login`         | Connexion admin, renvoie un jeton      |
| *       | `/api/admin/...`           | Tableau de bord, répartition, commandes, catalogue, zones, livreurs, colis, finances, réglages (jeton requis) |
| POST    | `/api/restaurant/login`    | Connexion d'un gérant ou d'un membre de son équipe, renvoie un jeton et le rôle |
| *       | `/api/restaurant/team` | Équipe du restaurant (gérant et manageuse) |
| POST    | `/api/restaurant/orders/:id/paid` · `/driver-message` | Encaisser au comptoir, prévenir le livreur |
| *       | `/api/restaurant/...`      | Commandes, statuts, carte, réglages et relevés du restaurant connecté (jeton requis) |
| POST    | `/api/restaurant/password/forgot` · `/password/reset` | Code par SMS et nouveau mot de passe |
| PATCH   | `/api/restaurant/status` | Ouvrir ou fermer, avec durée |
| POST    | `/api/restaurant/password` · `/sessions/logout-all` | Changer le mot de passe, déconnecter partout |
| GET/POST/DELETE | `/api/{restaurant,admin}/push` · `/push/key` · `/push/test` | Abonnement Web Push de l'appareil |
| POST    | `/api/restaurant/orders/:id/edit/quote` · `/edit` | Chiffrer puis enregistrer une modification de commande |
| POST    | `/api/livreur/otp/request` · `/otp/verify` | Connexion du livreur par code SMS (ou statut de candidature) |
| GET     | `/api/livreur/current`     | Courses proposées et en cours (interrogé toutes les 10 s) |
| POST    | `/api/livreur/assignments/:id/accept` · `/reject` | Réponse à une course proposée |
| POST    | `/api/livreur/orders/:id/status` | Récupérée ou livrée (heure de l'appareil, espèces reçues) |
| *       | `/api/livreur/...`         | Position, problème, espèces, gains, historique, profil, en ligne, alertes |
| POST    | `/api/admin/dispatch/issues/:id/resolve` | Marquer un problème signalé comme réglé |

Tous les montants sont des entiers en FCFA.
