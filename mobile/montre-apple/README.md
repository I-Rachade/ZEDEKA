# Zedeka Service pour Apple Watch (watchOS)

Appli SwiftUI autonome (watchOS 9 et plus, Apple Watch Series 4 et plus récentes), mêmes écrans que la version Wear OS :
code à 6 chiffres pour l'appairage, appels des tables du serveur attribué, **J'arrive** puis **Fait**, vibrations à
chaque nouvel appel, adresse du serveur local possible.

## Talkie de l'équipe

*Pour : …* choisit le collègue, la caisse ou toute la salle. **Parler** enregistre (15 s au plus), **Envoyer** l'envoie.
Les messages rapides partent d'un toucher. Les messages reçus vibrent et se jouent sur le haut-parleur de la montre.

## Limite d'Apple

watchOS ne laisse pas une appli lire Internet en continu en arrière-plan. L'appli lit les appels toutes les 4 secondes
**tant qu'elle est à l'écran** (poignet levé, ou écran toujours allumé). Pour qu'elle reste au premier plan pendant le
service : sur la montre, *Réglages > Général > Retour à l'horloge > Zedeka Service > Après 1 heure*.

Pour une vibration même appli fermée, il faut des notifications Apple (APNs), qui demandent le compte Apple Developer.
En attendant, l'appli Zedeka Restaurant de l'iPhone du serveur (notifications des appels) fait aussi vibrer la montre.

## Installer sur une vraie montre

Il faut un **compte Apple Developer** (99 $ par an) :

- **TestFlight** (recommandé, sans Mac) : l'action GitHub construit et envoie l'appli dans TestFlight, comme les
  applis iPhone. Le serveur installe TestFlight sur son iPhone, accepte l'invitation, et l'appli arrive sur la montre.
- **Avec un Mac et Xcode** : `brew install xcodegen && xcodegen generate`, ouvrir `ZedekaService.xcodeproj`, choisir
  l'équipe, brancher l'iPhone jumelé à la montre et lancer.

## Construire (contrôle)

`xcodegen generate` puis `xcodebuild -scheme ZedekaService -sdk watchsimulator CODE_SIGNING_ALLOWED=NO build`.
L'action GitHub *Montres des serveurs* le fait sur un Mac de GitHub à chaque changement.
