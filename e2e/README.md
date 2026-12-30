# Tests de bout en bout

Playwright joue les parcours principaux dans un vrai navigateur (Chromium, format téléphone), sur le vrai site
(`next dev`) branché sur la vraie API (`wrangler dev`) :

| Fichier | Parcours |
| --- | --- |
| `tests/auth.spec.ts` | Inscription par code SMS, choix du PIN, reconnexion par numéro et PIN (et PIN faux refusé) |
| `tests/meal.spec.ts` | Commande repas sans compte avec la position du client (prix au km), le restaurant accepte et prépare, la répartition affecte un livreur, le livreur accepte, récupère, remet et encaisse ; le client confirme la réception, note le livreur et le restaurant, et voit « Livrée » |
| `tests/parcel.spec.ts` | Colis : l'expéditeur crée un lien de position, le destinataire l'ouvre et partage sa position, le prix suit la distance |
| `tests/driverDelete.spec.ts` | Le directeur supprime un livreur en tapant « supprimer » : sans historique il est effacé, avec un historique son compte est fermé et son nom reste dans les anciennes données |
| `tests/restaurantDelete.spec.ts` | Le directeur supprime un restaurant en tapant « supprimer » : refusé tant qu'une commande est en cours ; sans commande il est effacé, avec des commandes il disparaît du site et ses accès sont fermés, mais la commande garde son nom |
| `tests/restaurant-location.spec.ts` | Position obligatoire d'un restaurant : création refusée sans position, lien envoyé au gérant, restaurant masqué, le gérant partage la position, l'admin peut le rendre visible |
| `tests/opening-hours.spec.ts` | Horaires d'ouverture : l'admin les saisit, le client voit la semaine et le restaurant fermé avec l'heure de réouverture, la commande est refusée, le gérant retrouve les mêmes horaires |
| `tests/table-order.spec.ts` | Commande à table : le gérant crée ses tables et leurs QR codes, le client scanne la table 2 et commande sur place sans numéro, le restaurant voit « Table 2 », la sert, le client voit « Servie à table » |
| `tests/on-site-only.spec.ts` | Partenaire sur place seulement : le directeur le choisit dans la fiche, le restaurant disparaît de la liste des clients, sa page n'a plus de bouton « Ajouter » ; depuis le QR d'une table, le client commande |
| `tests/table-bell.spec.ts` | Sonnerie de table : le client de la table 4 demande l'addition en espèces, l'espace restaurant sonne avec un bandeau « Table 4 », « J'arrive » s'affiche chez le client, « Fait » ferme l'appel et le temps de réponse s'affiche ; sonnerie coupée, le bouton disparaît |
| `tests/table-relay.spec.ts` | Demande sans réponse : la table 7 demande des glaçons, Kossi ne répond pas ; au bout d'1 min Ama (même zone) voit « Kossi ne répond pas » et le client « Kossi est occupé » ; au bout de 2 min le gérant a l'alerte rouge, envoie Ama, qui répond « J'arrive » ; réglage « Si personne ne répond » |
| `tests/pos.spec.ts` | Mode caisse du restaurant : nouvelle commande en grand, tableau cuisine, file unique et caisse au choix, acceptation et étapes en un geste, mode retenu à la prochaine visite puis retour au mode complet |
| `tests/counter-sale.spec.ts` | Vente au comptoir sur téléphone : la quantité s'affiche sur le plat touché, « − » le retire, la barre du bas donne le nombre d'articles et le total, le ticket s'ouvre par-dessus la carte, « Vider » demande une confirmation, la vente part en cuisine |
| `tests/kitchen-call-waiter.spec.ts` | Plat prêt à table : la cuisine appuie sur « Appeler le serveur », le serveur de la table le voit dans « Mes tables » et répond « J'arrive », la cuisine voit « Kossi arrive », l'appel se ferme quand la commande est servie |
| `tests/restaurant-team.spec.ts` | Équipe du restaurant : le gérant ajoute une caissière, elle se connecte, ne voit que les commandes, accepte une commande à table, l'encaisse au comptoir (son nom reste sur la commande) et la sert |
| `tests/merchant.spec.ts` | Appli marchand : création de la boutique, envoi groupé (un colis saisi, un autre collé depuis une liste) avec contre-remboursement, livraison et encaissement par le livreur, solde de la boutique et reversement par le directeur |
| `tests/services.spec.ts` | Bouton Services : le directeur ouvre, annonce (« Bientôt ») ou cache chaque module ; mode livraison et moto seulement ; tuiles « Bientôt » non cliquables ; recherche d'un service ; ordre de la feuille ; colis coupé (page fermée, API refuse) ; tout caché, plus de bouton du milieu |
| `tests/service-requests.spec.ts` | Les cinq services : le directeur les ouvre et règle un tarif, donne des services à un livreur ; trois clients font une demande de chaque service ; le livreur ne voit que ses services, prend le gaz, en route, sur place, termine avec le prix du gaz ; le client voit le total et note ; l'admin attribue la lessive et annule le dépannage ; garde-fous de l'API (service fermé, formulaire invalide, créneau, demande d'un autre client, service absent du profil) |
| `tests/slot.spec.ts` | Retrait programmé dans 1 h 30 : proposé tout de suite en réservation (3 min pour répondre) au livreur le plus proche, qui l'accepte, le voit dans « Mes retraits programmés », reçoit quand même une course normale, puis se désiste (plus d'1 h avant) et la course redevient libre |
| `tests/fleet.spec.ts` | Pièces et motos : le livreur indépendant voit ses pièces sans pouvoir les changer, change sa plaque et la photo de sa moto ; le directeur ajoute sa photo de profil et sa pièce d'identité avec ses dates ; le salarié choisit une moto du parc pour passer en ligne et la rend hors ligne ; le conducteur Zed s'inscrit sans photo ni pièce, le directeur les ajoute sur sa demande puis valide |
| `tests/call.spec.ts` | Appel dans l'appli : le client appelle le livreur depuis le suivi, le livreur décroche, la voix passe (micro simulé), il raccroche ; puis il rappelle l'expéditeur, qui refuse ; livreur sur l'accueil, le bandeau « Afi vous appelle » ouvre la course et décroche. Aucun numéro dans l'écran d'appel |
| `tests/direct-call.spec.ts` | Appels directs : l'équipe appelle un livreur salarié depuis la page Admin « Appels », il décroche depuis le bandeau, la voix passe, le journal affiche « Terminé » ; ce livreur appelle un collègue salarié en service depuis l'onglet « Appels » ; un restaurant appelle Zedeka et l'admin répond depuis le bandeau |
| `tests/shared-tracking.spec.ts` | Lien de suivi ouvert sans compte : carte et livreur en route, aucun numéro ni adresse ; onglet Commandes : suivi d'une livraison en tapant son code (minuscules et espaces acceptés) |
| `tests/loyalty.spec.ts` | Zedeka+, fidélité et pub : un restaurant mis en avant (badge « Sponsorisé »), une cliente demande Zedeka+, l'équipe encaisse et l'active, sa livraison de repas est offerte ; un défi lancé par l'équipe apparaît dans l'appli du livreur |
| `tests/manual-order.spec.ts` | Saisie au back-office : une livraison de repas demandée sur WhatsApp (plats de la carte, point sur la carte, prix calculé), reçue par le restaurant à accepter, puis un colis demandé par téléphone ; le canal et l'auteur s'affichent dans le détail et la liste |
| `tests/install-gate.spec.ts` | Écran « Installer Zedeka » à chaque visite : bouton d'installation sur Android (marche à suivre si le navigateur n'ouvre pas sa fenêtre), trois étapes Safari sur iPhone, « Continuer sur le web » le ferme pour la visite, plus rien quand Zedeka est déjà installée |
| `tests/menu-order.spec.ts` | Ordre de la carte : le gérant remonte la rubrique « Boissons » et un plat, enregistre, le client voit les rubriques et les plats dans ce nouvel ordre ; l'admin change l'ordre par l'API ; un plat commandé 3 fois passe dans « Les plus commandés » en tête de la page |
| `tests/restaurants-boutiques.spec.ts` | Backoffice : un partenaire est soit un restaurant (page Restaurants), soit une boutique (page Boutiques, onglets Catalogue, Envois de colis et Reversements) ; « Ajouter une boutique » ne propose plus le type |
| `tests/i18n.spec.ts` | Bouton FR / EN : textes, cookie gardé au rechargement, pages rendues côté serveur et erreurs de l'API |

## Lancer

```bash
cd backend && npm install && cd ..
cd frontend && npm install && cd ..
cd e2e
npm install
npx playwright install chromium   # une fois
npm test                          # ou npm run test:ui pour suivre pas à pas
npm run report                    # rapport HTML, avec captures et traces des échecs
```

Playwright démarre tout seul l'API sur le port 8788 et le site sur le port 3100, à côté de `npm run dev` (8787 et
3000). Arrêtez d'abord un `next dev` déjà lancé dans `frontend/` : deux `next dev` ne partagent pas le dossier `.next`.

- La base D1 des tests est neuve à chaque lancement (`e2e/.state/`, migrations et `npm run db:seed`) ; celle de
  `npm run dev` n'est pas touchée. Hors CI, des serveurs déjà lancés sur 8788 et 3100 sont réutilisés.
- Les codes SMS s'affichent à l'écran (`OTP_DEV_CODES=true`) ; mots de passe et clé admin de test dans `env.mjs`.
- Chaque test crée ses propres données (restaurant, livreur, numéros uniques) par l'API admin
  (`tests/fixtures.ts`) et envoie une adresse IP fictive à lui, pour ne pas buter sur les limites de l'API.
- En CI : `.github/workflows/e2e.yml`, à chaque changement de `backend/`, `frontend/` ou `e2e/`.
