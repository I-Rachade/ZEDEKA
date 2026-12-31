import type { NextFunction, Request, Response } from "express";

// L'API écrit ses messages en français. Pour un visiteur qui a choisi l'anglais (cookie `lang` posé par le site,
// ou en-tête `x-lang` pour les appels faits par le serveur du site), les messages connus sont traduits
// juste avant l'envoi de la réponse. Un message absent du dictionnaire reste en français.

export type Lang = "fr" | "en";

export function langOf(req: Pick<Request, "get">): Lang {
  const header = req.get("x-lang");
  if (header === "en" || header === "fr") return header;
  const cookie = /(?:^|;\s*)lang=(en|fr)(?:;|$)/.exec(req.get("cookie") ?? "");
  return cookie?.[1] === "en" ? "en" : "fr";
}

const EN: Record<string, string> = {
  // Parrainage et livraison offerte
  "Code de parrainage invalide": "Invalid referral code",
  "Code de parrainage inconnu": "Unknown referral code",
  "Vous avez déjà indiqué le code d'un ami": "You have already entered a friend's code",
  "C'est votre propre code : partagez-le à vos amis": "This is your own code: share it with your friends",
  "Cet ami a déjà utilisé votre code": "This friend has already used your code",
  "Le parrainage est réservé aux nouveaux clients, avant leur première commande livrée": "Referral is for new customers, before their first delivered order",
  "Code de parrainage indisponible, réessayez": "Referral code unavailable, please try again",
  "Vous n'avez pas de livraison offerte disponible": "You have no free delivery available",
  "La livraison offerte ne se cumule pas avec un code promo": "The free delivery cannot be combined with a promo code",
  "La livraison offerte vaut pour une commande livrée": "The free delivery applies to a delivered order",
  // Messagerie client ↔ livreur
  "Conversation introuvable": "Conversation not found",
  "Écrivez un message": "Write a message",
  "Message trop long (500 caractères au plus)": "Message too long (500 characters max)",
  "La conversation s'ouvre dès qu'un livreur a accepté la course": "The conversation opens once a rider has accepted the delivery",
  "Livraison terminée : la conversation est archivée": "Delivery finished: the conversation is archived",
  "Trop de messages d'un coup, patientez un instant": "Too many messages at once, please wait a moment",
  "Cette course a été confiée à un autre livreur": "This delivery was given to another rider",
  // Connexion, comptes, codes
  "Connexion requise": "Sign-in required",
  "Session expirée, reconnectez-vous": "Session expired, please sign in again",
  "Jeton invalide": "Invalid token",
  "Adresse ou mot de passe incorrect": "Wrong address or password",
  "Adresse e-mail invalide": "Invalid email address",
  "Compte désactivé ou supprimé": "Account deactivated or deleted",
  "Une commande est en cours. Attendez sa livraison ou annulez-la avant de supprimer votre compte.": "An order is in progress. Wait for it to be delivered or cancel it before deleting your account.",
  "Un Zed est en cours ou réservé. Terminez ou annulez la course avant de supprimer votre compte.": "A Zed ride is in progress or booked. Finish or cancel it before deleting your account.",
  // Pièces, plaque et motos du parc (application livreur)
  "Pièce inconnue": "Unknown document",
  "Photo introuvable": "Photo not found",
  "La moto vient du parc Zedeka : sa photo est gérée par l'équipe": "This motorbike belongs to the Zedeka fleet: the team manages its photo",
  "Votre photo et vos pièces sont ajoutées par l'équipe Zedeka": "Your photo and documents are added by the Zedeka team",
  "Livreur introuvable": "Rider not found",
  "Votre plaque est celle de la moto du parc que vous prenez": "Your plate is the one of the fleet motorbike you take",
  "Choisissez la moto du parc avec laquelle vous travaillez": "Pick the fleet motorbike you are working with",
  "Cette moto vient d'être prise par un autre livreur": "Another rider has just taken this motorbike",
  "Cette moto est retirée du service": "This motorbike is out of service",
  "Moto introuvable": "Motorbike not found",
  "Indiquez la date de délivrance": "Enter the issue date",
  "Indiquez la date d'expiration": "Enter the expiry date",
  "Date invalide": "Invalid date",
  "La date de délivrance ne peut pas être dans le futur": "The issue date cannot be in the future",
  "La date d'expiration doit être après la date de délivrance": "The expiry date must be after the issue date",
  "Cette pièce est expirée : envoyez une pièce en cours de validité": "This ID has expired: send a valid one",
  "Ajoutez la photo": "Add the photo",
  "Pièce d'identité expirée : ajoutez la nouvelle avant de valider": "ID expired: add the new one before approving",
  "Dossier incomplet : ajoutez la photo et la pièce d'identité avant de valider": "Incomplete file: add the photo and the ID before approving",
  "Les motos du parc sont pour les livreurs salariés de Zedeka": "Fleet motorbikes are for Zedeka's employed riders",
  // Courses Zed réservées à l'avance
  "Heure invalide": "Invalid time",
  "Réservez au moins 30 minutes à l'avance": "Book at least 30 minutes ahead",
  "Réservez au plus 7 jours à l'avance": "Book at most 7 days ahead",
  "Indiquez où vous allez pour réserver une course": "Say where you are going to book a ride",
  "Plan Zed en cours et dossier validé nécessaires pour retenir une course": "An active Zed plan and an approved file are needed to take a booked ride",
  "Course introuvable ou déjà partie": "Ride not found or already started",
  "Vous avez déjà une course réservée à moins d'une heure de celle-ci": "You already have a booked ride less than an hour from this one",
  "Un autre Zed vient de retenir cette course": "Another Zed just took this ride",
  "L'heure est arrivée : la course est déjà à vous, annulez-la depuis la course en cours": "It is time: the ride is already yours, cancel it from the current ride",
  "Vous avez une course en cours. Terminez-la avant de supprimer votre compte.": "You have a delivery in progress. Finish it before deleting your account.",
  "Vous avez encore des espèces à remettre. Remettez-les à Zedeka avant de supprimer votre compte.": "You still have cash to hand over. Give it to Zedeka before deleting your account.",
  "Vous ne pouvez pas supprimer votre propre compte": "You can't delete your own account",
  "Réservé au directeur": "Director only",
  "Le salaire est réservé au directeur": "Salary is for the director only",
  "Le statut salarié et le salaire sont réservés au directeur": "Staff status and salary are for the director only",
  "Mot de passe : 10 caractères minimum": "Password: 10 characters minimum",
  "Vous ne pouvez pas retirer vos propres droits de directeur": "You can't remove your own director rights",
  "Accès réservé à l'équipe Zedeka": "Access restricted to the Zedeka team",
  "Connexion admin désactivée : secrets du serveur trop faibles (voir les journaux du Worker)": "Admin sign-in disabled: server secrets are too weak (see the Worker logs)",
  "Mot de passe incorrect": "Wrong password",
  "Accès réservé au gérant ou à la manageuse": "Restricted to the owner or the manager",
  "Le numéro, l'adresse et le logo sont réservés au gérant": "Phone, address and logo can only be changed by the owner",
  "Encaissement au comptoir impossible pour cette commande": "This order can't be paid at the counter",
  "Commande déjà payée": "Order already paid",
  "Écrivez le message": "Write the message",
  "Aucun livreur à prévenir pour cette commande": "No rider to notify for this order",
  "Nom : 2 caractères minimum": "Name: 2 characters minimum",
  "Cette adresse est déjà utilisée par un compte restaurant": "This address is already used by a restaurant account",
  "30 membres au maximum": "30 members maximum",
  "Seul le gérant ajoute une manageuse": "Only the owner can add a manager",
  "Seul le gérant gère les manageuses": "Only the owner manages managers",
  "Membre introuvable": "Member not found",
  "Mot de passe actuel incorrect": "Current password is wrong",
  "Mot de passe actuel requis": "Current password required",
  "E-mail ou mot de passe incorrect": "Wrong email or password",
  "Code incorrect": "Wrong code",
  "Le code PIN a 4 chiffres": "The PIN has 4 digits",
  "Code PIN trop facile à deviner. Évitez 1234, 0000 ou 1212.": "PIN too easy to guess. Avoid 1234, 0000 or 1212.",
  "Identifiant ou code PIN incorrect": "Wrong phone, email or PIN",
  "Numéro ou code PIN incorrect": "Wrong number or PIN",
  "Relevé introuvable": "Statement not found",
  "Ce commerce n'a pas de numéro mobile money : ajoutez-le dans sa fiche": "This business has no mobile money number: add it to its profile",
  "Numéro mobile money invalide (8 chiffres du Togo)": "Invalid mobile money number (8-digit Togo number)",
  "Le numéro, l'adresse, le logo et le numéro de reversement sont réservés au gérant": "The phone number, address, logo and payout number are for the manager only",
  "Seul le gérant choisit son code PIN": "Only the manager can choose their PIN",
  "Mot de passe ou code PIN actuel requis": "Current password or PIN required",
  "Mot de passe ou code PIN actuel incorrect": "Wrong current password or PIN",
  "Cet article n'est pas sur votre carte": "This item isn't in your catalogue",
  "Bannière introuvable": "Banner not found",
  "Ce compte n'a pas encore de code PIN. Recevez un code par SMS pour le créer.": "This account has no PIN yet. Get a code by text message to create one.",
  "Trop d'essais. Réessayez dans 15 min ou choisissez « Code PIN oublié ».": "Too many attempts. Try again in 15 min or choose “Forgot your PIN?”.",
  "Code PIN actuel incorrect": "Current PIN is wrong",
  "Pas encore de code PIN pour ce compte. Recevez un code par SMS pour le créer, ou demandez-le à la répartition.": "No PIN yet for this account. Get a code by SMS to create one, or ask dispatch.",
  "Cette adresse e-mail est déjà utilisée par un autre livreur": "This email address is already used by another rider",
  "Le nom, le numéro, l'e-mail, le statut salarié et le salaire sont réservés au directeur": "Name, number, email, staff status and salary are for the director only",
  "Cette adresse e-mail est déjà utilisée par un autre compte": "This email address is already used by another account",
  "L'envoi par e-mail n'est pas encore disponible. Recevez le code par SMS.": "Sending by email isn't available yet. Get the code by text message.",
  "Rien à modifier": "Nothing to change",
  "L'envoi du code par e-mail n'est pas encore activé. Demandez au directeur de changer votre mot de passe dans Équipe.": "Sending the code by email isn't enabled yet. Ask the director to change your password in Team.",
  "Le code a 6 chiffres": "The code has 6 digits",
  "Code expiré. Demandez-en un nouveau.": "Code expired. Request a new one.",
  "Trop d'essais. Demandez un nouveau code.": "Too many attempts. Request a new code.",
  "Trop de codes demandés. Réessayez dans une heure.": "Too many codes requested. Try again in an hour.",
  "Trop de demandes. Réessayez dans une heure.": "Too many requests. Try again in an hour.",
  "Trop de tentatives. Réessayez dans une minute.": "Too many attempts. Try again in a minute.",
  "Ce numéro ne peut pas recevoir de SMS.": "This number can't receive text messages.",
  "L'envoi du code a échoué. Réessayez dans un instant.": "Sending the code failed. Try again in a moment.",
  "L'envoi du code a échoué. Réessayez dans un instant ou contactez Zedeka sur WhatsApp.": "Sending the code failed. Try again in a moment or contact Zedeka on WhatsApp.",
  "L'envoi du code par e-mail n'est pas encore disponible. Contactez Zedeka sur WhatsApp.": "Sending the code by email isn't available yet. Contact Zedeka on WhatsApp.",
  "Vérification impossible pour le moment. Réessayez dans un instant.": "Verification isn't possible right now. Try again in a moment.",
  "L'envoi des codes n'est pas encore disponible. Commandez sans compte en attendant.": "Sign-in codes aren't available yet. Order without an account for now.",
  "L'envoi des codes n'est pas encore disponible. Appelez la répartition.": "Sign-in codes aren't available yet. Call dispatch.",
  "Aucun livreur n'est inscrit avec ce numéro.": "No driver is registered with this number.",
  "Compte livreur suspendu. Appelez la répartition.": "Driver account suspended. Call dispatch.",
  "Ce numéro est déjà enregistré": "This number is already registered",
  "Au moins un chiffre": "At least one digit",
  "Au moins une lettre": "At least one letter",
  "Un chiffre requis": "A digit is required",
  "Une majuscule requise": "An uppercase letter is required",
  "Une minuscule requise": "A lowercase letter is required",
  "8 caractères minimum": "8 characters minimum",
  "au moins 8 caractères": "at least 8 characters",

  // Validation
  "Données invalides": "Invalid data",
  "Demande vide : aucune donnée reçue": "Empty request: no data received",
  "Certains champs sont à corriger.": "Some fields need fixing.",
  "champ obligatoire": "required field",
  "type invalide": "invalid type",
  "valeur non autorisée": "value not allowed",
  "Cette valeur existe déjà": "This value already exists",
  "Numéro de téléphone invalide": "Invalid phone number",
  "Numéro togolais invalide": "Invalid Togolese number",
  "Numéro togolais invalide (8 chiffres)": "Invalid Togolese number (8 digits)",
  "Numéro Mobile Money invalide": "Invalid mobile money number",
  "e-mail invalide": "invalid email",
  "lien invalide": "invalid link",
  "Le lien doit commencer par https://": "The link must start with https://",
  "heure au format HH:MM": "time in HH:MM format",
  "minuscules, chiffres et tirets": "lowercase letters, digits and hyphens",
  "Nom obligatoire": "Name required",
  "Prénom obligatoire": "First name required",
  "Indiquez votre nom": "Enter your name",
  "Indiquez le nom du commerce": "Enter the business name",
  "Indiquez le quartier": "Enter the neighbourhood",
  "Indiquez une adresse ou un repère": "Enter an address or a landmark",
  "Donnez un nom à l'adresse": "Give the address a name",
  "Décrivez un repère (portail, boutique, église…)": "Describe a landmark (gate, shop, church…)",
  "Choisissez la zone": "Choose the zone",
  "Choisissez une zone": "Choose a zone",
  "Choisissez un opérateur": "Choose an operator",
  "Choisissez un type de commerce": "Choose a business type",
  "Choisissez une formule": "Choose a plan",
  "Vous devez accepter les conditions": "You must accept the terms",
  "Votre accord est nécessaire": "Your consent is required",
  "Entre 5 et 180 min": "Between 5 and 180 min",
  "Doit être ≥ au minimum": "Must be ≥ the minimum",
  "Fichier obligatoire": "File required",
  "Format non accepté": "Format not accepted",
  "Fichier trop lourd (max 2 Mo)": "File too large (max 2 MB)",
  "Fichier refusé": "File rejected",
  "Une candidature existe déjà avec cet e-mail.": "An application already exists with this email.",
  "Zone inconnue": "Unknown zone",
  "Zone inconnue.": "Unknown zone.",

  // Introuvables
  Introuvable: "Not found",
  "Commande introuvable": "Order not found",
  "Répondez depuis le téléphone qui a passé la commande": "Answer from the phone that placed the order",
  "Cette commande est déjà clôturée : le livreur ne change plus": "This order is already closed: the rider can no longer change",
  "La commande vient de changer : rechargez-la": "The order has just changed: reload it",
  "La commande vient de changer : rechargez la course": "The order has just changed: reload the delivery",
  "Restaurant introuvable": "Restaurant not found",
  "Table introuvable": "Table not found",
  "La sonnerie n'est pas activée dans ce restaurant : faites signe au serveur.": "Table calls are turned off in this restaurant: please wave to a waiter.",
  "Écrivez votre demande": "Write your request",
  "120 caractères au maximum": "120 characters maximum",
  "Cet appel a déjà été pris en charge": "This call has already been taken",
  "Appel introuvable": "Call not found",
  "Ce QR code de table n'est plus valable : demandez-en un nouveau au restaurant.": "This table QR code is no longer valid: ask the restaurant for a new one.",
  "Indiquez un nombre de tables entre 1 et 50": "Enter a number of tables between 1 and 50",
  "Plat introuvable": "Dish not found",
  "Course introuvable": "Delivery not found",
  "Zone introuvable": "Zone not found",
  "Candidature introuvable": "Application not found",
  "Signalement introuvable": "Report not found",
  "Fichier introuvable": "File not found",
  "Adresse introuvable": "Address not found",
  "Article introuvable dans la commande": "Item not found in the order",
  "Demande introuvable ou expirée": "Request not found or expired",
  "Aucune commande ne correspond à ce code et ce numéro": "No order matches this code and number",
  "Aucun colis ne correspond à ce code et ce numéro": "No parcel matches this code and number",
  // Audit du 15 décembre 2026
  "Agissez depuis le compte ou le téléphone qui a envoyé le colis": "Act from the account or phone that sent the parcel",
  "La livraison offerte ne vaut pas pour une commande facturée à l'entreprise": "Free delivery does not apply to an order billed to your company",
  "Commande facturée à une entreprise : connectez-vous avec un numéro inscrit dans ce compte entreprise pour ajouter votre part": "This order is billed to a company: sign in with a number registered in that company account to add your share",
  "Aucune livraison précédente à ce numéro": "No previous delivery to this number",
  "Erreur interne": "Internal error",

  // Commandes et colis
  "Zone de livraison inconnue": "Unknown delivery zone",
  "Catégorie de colis inconnue": "Unknown parcel category",
  "Adresse de livraison trop courte": "Delivery address too short",
  "Placez le point de livraison": "Place the delivery point",
  "Le panier est vide": "The cart is empty",
  "Panier trop grand": "Cart too large",
  "Indiquez l'adresse ou la position du destinataire": "Enter the recipient's address or location",
  "Indiquez l'adresse ou la position du retrait": "Enter the pickup address or location",
  "Indiquez le code de la commande et le numéro utilisé": "Enter the order code and the number used",
  "Indiquez votre nom avant de demander la position": "Enter your name before requesting the location",
  "Le paiement mobile money n'est pas encore disponible : choisissez les espèces.": "Mobile money isn't available yet: choose cash.",
  "Le lien de position a expiré : demandez-en un nouveau, ou indiquez l'adresse.": "The location link has expired: request a new one, or enter the address.",
  "Ce lien n'est plus valable. Contactez la personne qui vous envoie le colis.": "This link is no longer valid. Contact the person sending you the parcel.",
  "Le colis est déjà confié à un livreur : la position ne peut plus être demandée.": "The parcel is already with a driver: the location can no longer be requested.",
  "Le colis est déjà confié à un livreur : contactez Zedeka pour changer le point de livraison.": "The parcel is already with a driver: contact Zedeka to change the delivery point.",
  "Le lien de position a expiré : créez-en un nouveau, ou placez le point vous-même.": "The location link has expired: create a new one, or place the point yourself.",
  "La position n'a pas encore été partagée : attendez la réponse, ou placez le point vous-même.":
    "The location hasn't been shared yet: wait for the answer, or place the point yourself.",
  "Indiquez le point de livraison : votre position, un point sur la carte, un lien Google Maps, ou un lien envoyé à la personne livrée.":
    "Set the delivery point: your location, a point on the map, a Google Maps link, or a link sent to the person receiving it.",
  "Recherche indisponible pour le moment. Déplacez la carte, ou collez un lien Google Maps.": "Search is unavailable right now. Move the map, or paste a Google Maps link.",
  "Position introuvable dans ce lien. Dans Google Maps, touchez le point puis « Partager » et copiez le lien.":
    "No location found in this link. In Google Maps, tap the point, then “Share”, and copy the link.",
  "En attente de la position du destinataire : le prix n'est pas encore fixé": "Waiting for the recipient's location: the price isn't set yet",
  "Cette commande est déjà clôturée": "This order is already closed",
  "Commande annulée": "Order cancelled",
  "Montants non modifiables sur une commande clôturée": "Amounts can't be changed on a closed order",
  "La remise dépasse le montant de la commande": "The discount exceeds the order amount",
  "Attribuez d'abord la zone de livraison": "Assign the delivery zone first",
  "Indiquez le motif d'annulation": "Enter the cancellation reason",
  "Livreur indisponible": "Driver unavailable",
  "Position du destinataire non reçue dans les 24 heures": "Recipient's location not received within 24 hours",

  // Restaurants
  "Le restaurant est momentanément fermé.": "The restaurant is temporarily closed.",
  "Le restaurant est fermé à cette heure-ci.": "The restaurant is closed at this time.",
  "Un créneau doit avoir une heure d'ouverture et une heure de fermeture différentes": "A time slot needs different opening and closing times",
  "21 créneaux au maximum": "21 time slots maximum",
  "Ce restaurant ne prend pas de commandes pour le moment.": "This restaurant isn't taking orders right now.",
  "Action impossible à ce stade de la commande": "Not possible at this stage of the order",
  "La commande ne peut plus être modifiée": "The order can no longer be changed",
  "La commande ne peut pas être vide : annulez-la plutôt": "The order can't be empty: cancel it instead",
  "Article modifié deux fois": "Item changed twice",
  "Aucune modification": "No changes",
  "Indiquez la raison (ex. plus de poulet)": "Enter the reason (e.g. out of chicken)",
  "Indiquez la raison du refus": "Enter the reason for rejecting",
  "Le délai minimum dépasse le maximum": "The minimum time exceeds the maximum",
  "Le minimum dépasse le maximum": "The minimum exceeds the maximum",
  "Indiquez le prix par km": "Enter the price per km",
  "Cette candidature a déjà été traitée": "This application has already been processed",
  "Un restaurant utilise déjà cet e-mail": "A restaurant already uses this email",
  "Période invalide": "Invalid period",
  "Aucune somme à encaisser pour ce livreur": "Nothing to collect from this driver",
  "Aucune commande à régler sur cette période": "No orders to settle for this period",
  "Service de notification inconnu": "Unknown notification service",

  // Appli marchand
  "Créez d'abord votre boutique": "Create your shop first",
  "Votre boutique est suspendue : contactez Zedeka": "Your shop is suspended: contact Zedeka",
  "Votre boutique existe déjà": "Your shop already exists",
  "Colis introuvable": "Parcel not found",
  "Ajoutez au moins un colis": "Add at least one parcel",
  "Un livreur a déjà ce colis : contactez Zedeka pour l'annuler": "A driver already has this parcel: contact Zedeka to cancel it",
  "Aucun colis n'attend le ramassage": "No parcel is waiting for pickup",
  "Demande déjà envoyée : l'équipe arrive": "Request already sent: the team is on its way",
  "Position du ramassage incomplète": "Incomplete pickup position",
  "Position du destinataire incomplète": "Incomplete recipient position",
  "Heure invalide (HH:MM)": "Invalid time (HH:MM)",
  "Boutique introuvable": "Shop not found",
  "Aucun colis livré à reverser pour cette boutique": "No delivered parcel to pay out for this shop",

  // Formule partenaire (page « Devenir partenaire »)
  Abonnement: "Subscription",
  "Un prix fixe chaque mois, et 5 % de commission sur vos ventes.": "A fixed price each month, and 5% commission on your sales.",
  "Page commerce et QR code": "Business page and QR code",
  "Commandes reçues sur votre espace partenaire": "Orders received in your partner area",
  "Livraison par les livreurs Zedeka": "Delivery by Zedeka drivers",
  "Aucune commission sur les commandes": "No commission on orders",

  // Livreurs
  "Délai dépassé : la course a été retirée": "Time's up: the delivery was withdrawn",
  "Cette course ne vous est plus proposée": "This delivery is no longer offered to you",
  "La répartition a confié cette course à un autre livreur": "Dispatch gave this delivery to another driver",
  "Le restaurant n'a pas encore accepté la commande": "The restaurant hasn't accepted the order yet",
  "Étape impossible pour cette commande": "Step not possible for this order",
  "Indiquez le montant reçu en espèces": "Enter the cash amount received",
  "Le montant reçu diffère du total : indiquez pourquoi": "The amount received differs from the total: say why",
  "Pas de réponse": "No answer",
};

// Messages construits avec une valeur (montant, nom, nombre).
const OPENING_DAY_EN: Record<string, string> = {
  "aujourd'hui": "today",
  demain: "tomorrow",
  dimanche: "on Sunday",
  lundi: "on Monday",
  mardi: "on Tuesday",
  mercredi: "on Wednesday",
  jeudi: "on Thursday",
  vendredi: "on Friday",
  samedi: "on Saturday",
};

const PATTERNS: [RegExp, (...m: string[]) => string][] = [
  [/^Commande minimum : (.+) \(hors livraison\)$/, (a) => `Minimum order: ${a} (excluding delivery)`],
  [/^(\d+) courses réservées au plus : annulez-en une d'abord$/, (n) => `${n} booked rides at most: cancel one first`],
  [/^(\d+) adresses au maximum$/, (n) => `${n} addresses maximum`],
  [/^(\d+) tables au maximum$/, (n) => `${n} tables maximum`],
  [/^Trop d'essais\. Réessayez dans (\d+) min ou choisissez « Code PIN oublié »\.$/, (n) => `Too many attempts. Try again in ${n} min or choose “Forgot your PIN?”.`],
  [/^Patientez (\d+) s avant de demander un nouveau code$/, (n) => `Wait ${n} s before requesting a new code`],
  [/^Code incorrect\. Encore (\d+) essais?\.$/, (n) => `Wrong code. ${n} attempt${n === "1" ? "" : "s"} left.`],
  [/^Article indisponible : un plat retiré de la carte$/, () => "Item unavailable: a dish removed from the menu"],
  [/^Article indisponible : (.+)$/, (x) => `Item unavailable: ${x}`],
  [/^Le restaurant sera fermé (?:le (\S+) à (\d\d:\d\d)|à cette heure) : choisissez une autre heure\.$/, (day, time) => `The restaurant will be closed ${day ? `on ${({ lundi: "Monday", mardi: "Tuesday", mercredi: "Wednesday", jeudi: "Thursday", vendredi: "Friday", samedi: "Saturday", dimanche: "Sunday" } as Record<string, string>)[day] ?? day}s at ${time}` : "at that time"}: choose another time.`],
  [/^Le panier (ZK\d{4}) est réservé au numéro laissé pendant le live$/, (c) => `Basket ${c} is reserved for the number given during the live`],
  [/^Trop loin pour la livraison : ce restaurant livre jusqu'à (\d+) km, vous êtes à (.+) km\. Choisissez un restaurant plus proche, ou le retrait sur place\.$/, (max, km) => `Too far for delivery: this restaurant delivers up to ${max} km, you are ${km} km away. Choose a closer restaurant, or pickup.`],
  [/^Choisissez une variante pour « (.+) »$/, (x) => `Choose an option for “${x}”`],
  [/^Supplément indisponible pour « (.+) »$/, (x) => `Add-on unavailable for “${x}”`],
  [/^Quantité invalide pour (.+)$/, (x) => `Invalid quantity for ${x}`],
  [/^Retirez au moins une unité de (.+) pour la remplacer$/, (x) => `Remove at least one ${x} to replace it`],
  [/^Remplacement indisponible pour (.+)$/, (x) => `Replacement unavailable for ${x}`],
  [/^Le remplacement de (.+) doit coûter au plus le même prix$/, (x) => `The replacement for ${x} must cost no more than the same price`],
  [/^Colis (\d+) : (.+)$/, (n, rest) => `Parcel ${n}: ${translateMessage(rest, "en")}`],
  [/^au moins (\d+) caractère\(s\)$/, (n) => `at least ${n} character(s)`],
  [/^au plus (\d+) caractères$/, (n) => `at most ${n} characters`],
  [/^minimum (\S+)$/, (n) => `minimum ${n}`],
  [/^maximum (\S+)$/, (n) => `maximum ${n}`],
  [/^Champ manquant : (.+)$/, (f) => `Missing field: ${f}`],
  [
    /^Le restaurant est fermé à cette heure-ci\. Ouverture (aujourd'hui|demain|dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi) à (\d{2}:\d{2})\.$/,
    (d, time) => `The restaurant is closed at this time. Opens ${OPENING_DAY_EN[d]} at ${time}.`,
  ],
];

export function translateMessage(text: string, lang: Lang): string {
  if (lang === "fr") return text;
  const exact = EN[text];
  if (exact) return exact;
  for (const [re, fn] of PATTERNS) {
    const m = re.exec(text);
    if (m) return fn(...m.slice(1));
  }
  // Message zod préfixé par le champ : « items.0.quantity : au moins 1 caractère(s) ».
  const field = /^([\w.]+) : (.+)$/.exec(text);
  if (field) {
    const inner = translateMessage(field[2], lang);
    if (inner !== field[2]) return `${field[1]}: ${inner}`;
  }
  return text;
}

export function translateDeep(value: unknown, lang: Lang): unknown {
  if (typeof value === "string") return translateMessage(value, lang);
  if (Array.isArray(value)) return value.map((v) => translateDeep(v, lang));
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translateDeep(v, lang)]));
  }
  return value;
}

// Traduit les réponses JSON pour les visiteurs en anglais (messages d'erreur, raisons de fermeture, formule…).
export function i18nResponses(req: Request, res: Response, next: NextFunction) {
  const lang = langOf(req);
  res.locals.lang = lang;
  if (lang !== "fr") {
    const json = res.json.bind(res);
    res.json = (body?: unknown) => json(translateDeep(body, lang));
  }
  next();
}
