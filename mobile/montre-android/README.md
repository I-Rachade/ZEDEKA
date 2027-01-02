# Zedeka Service pour montre Android (Wear OS)

Appli native (Java, sans dépendance) pour la montre des serveurs. Elle affiche et fait vibrer les appels et les
demandes des tables du serveur à qui le gérant a attribué la montre (API `/api/montre`, `backend/src/watches.ts`).

## Ce qu'elle fait

- **Appairage** : le gérant ou la manageuse ajoute la montre dans l'espace restaurant (page *Montres des serveurs*,
  module à activer par Zedeka). Un code à 6 chiffres s'affiche ; on le tape sur la montre. Pas d'e-mail ni de mot de
  passe sur la montre.
- **En service** : un service en premier plan lit les appels toutes les 5 secondes, même écran éteint. Nouvel appel
  ou nouvelle sonnerie du client : trois longues vibrations et une notification avec le bouton **J'arrive**.
- **Accueil sur un seul écran** (design A, 1er janvier 2027) : anneau de batterie autour du cadran, date et numéro de la montre (N° 12, donné par Zedeka),
  l'heure, le %, l'état des appels (gros bouton rouge = J'arrive) et trois boutons ronds (Talkie, Veille, Appeler).
  Aucun défilement ; les pages Talkie, Appeler et Tous les appels défilent. *Autoriser en arrière-plan* est dans
  les Réglages (page Appeler).
- **À l'écran** : les appels du serveur (rouge : en attente ; orange : renfort pour un collègue ; gris : en route),
  avec **J'arrive** puis **Fait**. **Fin de service** coupe les vibrations.
- **Démarrage avec la montre** : une montre appairée en mode kiosque rouvre Zedeka Service toute seule après un
  redémarrage, et aucune autre appli. Deux façons de le garantir : Zedeka propriétaire de la montre
  (`adb shell dpm set-device-owner com.zedeka.montre/.AdminReceiver`, kiosque complet), ou, sans câble, dans les
  réglages de la montre (maintenir 5 s le numéro de la montre) : **Ouvrir Zedeka au démarrage**, choisir Zedeka Service
  comme écran d'accueil, puis **Toujours**.
- **Configuration** : dans les mêmes réglages, le bouton **Configuration** ouvre tous les paramètres de la montre
  (Wi-Fi, écran, Gestes > « Réveil par inclinaison »…). Le kiosque revient au retour dans Zedeka. Les appels
  allument toujours l'écran et vibrent.
- **Batterie** : le niveau de la montre est affiché en permanence à côté du numéro de la montre (🔋 76 %, ⚡ en charge) ; sous
  20 % hors charge, un rappel orange. Le gérant voit le même niveau sur la page Montres des serveurs.
- **Talkie de l'équipe** : *Pour : …* choisit le collègue, la caisse ou toute la salle ; garder le doigt sur
  **Maintenir pour parler** enregistre un message vocal (15 s au plus) ; les messages rapides partent d'un toucher.
  Un message reçu fait deux petites vibrations et se joue sur le haut-parleur de la montre (s'il y en a un).
- **Serveur local** : bouton *Adresse du serveur* sur l'écran d'appairage (ex. `http://192.168.1.10:8080`). Une montre
  s'appaire sur le serveur qu'elle utilise.

## Montres compatibles

Montres **Wear OS** avec Wi-Fi (ou 4G) : Samsung Galaxy Watch 4 et plus récentes, Google Pixel Watch, montres Wear OS
de Mobvoi (TicWatch), Fossil, etc. Les montres 4G sous **Android classique** (Android 8 ou plus, Play Store et WhatsApp visibles, ex. « Ultra S9 ») marchent
aussi : l'appli n'utilise aucune bibliothèque Wear OS et s'affiche sur un écran carré. Installation la plus simple :
s'envoyer l'APK par WhatsApp sur la montre, l'ouvrir et accepter les « sources inconnues ».

Les montres « basiques » sans Wear OS (Huawei, Xiaomi, Amazfit) ne peuvent
pas installer d'appli : elles ne font que recopier les notifications du téléphone.

## Installer l'APK sur la montre (sans Play Store)

1. Télécharger `zedeka-montre-wear-os-apk` dans l'onglet **Actions** du dépôt (action *Montres des serveurs*), ou
   l'APK publié sur la page Découvrir.
2. Sur la montre : *Paramètres > Système > À propos > Informations logicielles*, toucher 7 fois *Version du logiciel*
   pour activer le mode développeur. Puis *Options pour les développeurs > Débogage ADB* et *Débogage via Wi-Fi*.
3. Sur un PC du même Wi-Fi, avec les outils Android (`adb`) :
   `adb pair IP:PORT` (code affiché par la montre), `adb connect IP:PORT`, puis `adb install app-release.apk`.
4. Ouvrir **Zedeka Service** sur la montre, autoriser les notifications, taper le code, puis, dans Réglages (page Appeler), toucher
   **Autoriser en arrière-plan** (sinon la montre peut couper Internet écran éteint).

Avec un compte Google Play Console, l'appli pourra aussi être publiée sur le Play Store pour Wear OS.

## Construire

`./gradlew assembleRelease` (Android SDK requis). Sans clé de production, l'APK est signé avec la clé de test du
dépôt (`app/montre-test.keystore`), suffisante pour une installation directe.
