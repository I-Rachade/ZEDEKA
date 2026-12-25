# API partenaires Zedeka (v1)

Pour un partenaire qui échange des livraisons avec Zedeka. Premier partenaire prévu : **Asigame Live**.
Statut : **proposition**, à valider par Rachade puis par le développeur d'Asigame Live. Rien n'est envoyé
au partenaire sans accord écrit de Rachade.

Deux sens :

| | Sens | Qui livre | Qui fait le support client |
|---|---|---|---|
| **API 1** | Asigame Live → Zedeka | un livreur Zedeka (priorité de Zedeka pendant un délai) | Asigame Live (le client ne voit pas Zedeka) |
| **API 2** | Zedeka → Asigame Live | un livreur indépendant Asigame Live qui a choisi « Recevoir aussi les commandes Zedeka » | Zedeka |

Valeurs encore **à confirmer** avec Asigame Live : délai de priorité (60 s par défaut), délai avant
proposition (120 s par défaut), pourcentage prélevé sur la livraison (partage 50/50 décidé), délai de reversement.

---

## Partie A — ce que Zedeka expose (développé, branche en revue)

Adresse de base : `https://<api zedeka>/api/partenaires/v1`

### Authentification

- Clé API donnée une seule fois par le directeur Zedeka (admin → partenaires API) : `zdk_…`.
- Chaque appel : en-tête `Authorization: Bearer zdk_…`.
- Clé absente, fausse, ou partenaire suspendu : `401`.
- Zedeka ne garde que l'empreinte SHA-256 de la clé. Clé perdue : on en crée une nouvelle (l'ancienne cesse de marcher).

### Devis à l'avance (avant que votre client valide son panier)

`POST /devis`

```json
{
  "pickup":  { "latitude": 6.13, "longitude": 1.23 },
  "dropoff": { "latitude": 6.15, "longitude": 1.21 },
  "weightKg": 1
}
```

Réponse `200` :

```json
{
  "quoteId": "dq_…",
  "deliveryFee": 500,
  "currency": "XOF",
  "distanceKm": 2.4,
  "expiresAt": "2026-12-25T08:15:00.000Z"
}
```

- Le prix est celui de la grille Zedeka au moment du devis. Montrez-le à votre client au panier.
- Envoyez ensuite `quoteId` dans `POST /livraisons` : tant que le devis est valable (15 min), le prix annoncé est
  gardé, même si la grille change entre-temps.
- Refus `409` si le devis a expiré, si les adresses ont bougé de plus de 50 m environ, ou si le colis est plus
  lourd que dans le devis. Demandez alors un nouveau devis.
- Sans `quoteId`, `POST /livraisons` calcule le prix comme avant.

### API 1 — Asigame Live confie une livraison à Zedeka

`POST /livraisons`

```json
{
  "ref": "ASG-10293",
  "pickup":  { "address": "…", "latitude": 6.13, "longitude": 1.23, "name": "Boutique Ama", "phone": "+22890000001" },
  "dropoff": { "address": "…", "latitude": 6.15, "longitude": 1.21, "name": "Kofi", "phone": "+22890000002" },
  "codAmount": 5000,
  "payer": "CUSTOMER",
  "paymentMethod": "CASH",
  "weightKg": 1,
  "note": "Fragile",
  "quoteId": "dq_…"
}
```

- `ref` : référence de la commande chez Asigame Live. Même `ref` envoyée deux fois : la même livraison est
  renvoyée (`"duplicate": true`), rien n'est créé en double.
- `codAmount` : prix des articles à encaisser à la livraison (0 si déjà payé).
- `payer` : `MERCHANT` (le marchand paie la livraison) ou `CUSTOMER` (le client la paie à la livraison).
- `paymentMethod` : `CASH` ou `MOBILE_MONEY`.
- Prix : grille Zedeka (distance et zone), comme pour un colis Zedeka. Avec `quoteId` (facultatif), le prix du devis.

Réponse `201` (même forme pour toutes les lectures) :

```json
{
  "ref": "ASG-10293",
  "code": "ZD-EQ9U-BKFQ",
  "status": "pending",
  "acceptBy": "2026-12-08T08:01:00.000Z",
  "courier": null,
  "position": null,
  "fee": 500,
  "cashToCollect": 5500,
  "codAmount": 5000,
  "payer": "CUSTOMER",
  "pickedUpAt": null, "deliveredAt": null, "cancelledAt": null, "reason": null
}
```

Statuts : `pending` → `accepted` → `picked_up` → `delivered`, ou `cancelled`, ou **`released`**.
`released` : aucun livreur Zedeka n'a pris la course avant `acceptBy`. La course est rendue à Asigame Live,
qui la propose à ses propres livreurs. Zedeka n'y touche plus.

Le livreur Zedeka est montré par son prénom seulement ; sa position n'est donnée que pendant la course.

`GET /livraisons/{ref}` : état actuel.

`POST /livraisons/{ref}/annuler` `{ "reason": "…" }` : possible tant que le colis n'est pas récupéré, sinon `409`.

### API 2 — un livreur Asigame Live prend une course Zedeka

Zedeka envoie l'offre au serveur d'Asigame Live (voir partie B). Puis Asigame Live appelle :

`POST /courses/{code}/accepter` `{ "courier": { "name": "Kossi A.", "phone": "+22890000003" } }`

- Premier qui accepte. Course déjà prise (par un autre livreur Asigame Live ou par un livreur Zedeka) : `409`.
- Réponse : contacts complets du retrait et du client, prix, somme à encaisser, et le support :
  `"support": "Zedeka · +228 78 27 87 44"`. Les numéros ne sont donnés qu'au livreur qui accepte.

`POST /courses/{code}/position` `{ "latitude": 6.14, "longitude": 1.22 }` : toutes les 15 à 30 s pendant la course.
Le client Zedeka voit le livreur bouger sur sa page de suivi.

`POST /courses/{code}/statut` :

- `{ "status": "picked_up" }` : colis récupéré.
- `{ "status": "delivered", "code": "1234" }` : livré (après `picked_up`). `code` : le code de remise que le client
  lit dans son suivi Zedeka et donne au livreur ; obligatoire quand la course en a un. Code faux : erreur 400 ;
  après 5 codes faux, la clôture est bloquée (erreur 423) et le support Zedeka termine la course.
- `{ "status": "failed", "reason": "…" }` : le livreur ne peut pas faire la course **avant** de l'avoir récupérée.
  La course revient à Zedeka. Après récupération : appeler le support Zedeka.

Latitude et longitude peuvent être ajoutées à chaque statut.

### Erreurs

`400` donnée invalide (`{ "error": "message" }`), `401` clé, `404` introuvable, `409` conflit d'état, `429` trop d'appels.

---

## Partie B — proposition : ce qu'Asigame Live développe

### B1. Deux adresses pour recevoir les messages de Zedeka

Asigame Live donne à Zedeka deux adresses HTTPS (elles peuvent être la même) :

| Adresse | Reçoit | Sert à |
|---|---|---|
| `webhookUrl` | `delivery.status` | API 1 : suivre ses commandes confiées à Zedeka |
| `offerUrl` | `job.offer` | API 2 : proposer les courses Zedeka à ses livreurs |

Chaque message est un `POST` JSON avec deux en-têtes :

- `X-Zedeka-Timestamp` : heure d'envoi (secondes Unix).
- `X-Zedeka-Signature` : `sha256=` + HMAC-SHA256(secret `whsec_…`, `"{timestamp}.{corps brut}"`) en hexadécimal.

Asigame Live doit :

1. recalculer la signature avec le secret et refuser si elle diffère ;
2. refuser un message de plus de 5 minutes ;
3. répondre `2xx` vite (moins de 8 s). Sinon Zedeka renvoie le message à la minute suivante.
   Un même message peut donc arriver deux fois : traiter selon `ref` / `code` + `status`.

Exemple de vérification (Node.js) :

```js
import crypto from "node:crypto";

function verifyZedeka(req, rawBody, secret) {
  const ts = req.get("X-Zedeka-Timestamp");
  const sig = req.get("X-Zedeka-Signature") ?? "";
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}
```

### B2. Message `delivery.status` (API 1)

```json
{ "event": "delivery.status", "sentAt": "…", "delivery": { …même forme que GET /livraisons/{ref}… } }
```

À faire chez Asigame Live :

- mettre à jour la commande et la page de suivi **sous la marque Asigame Live** (le client ne voit pas Zedeka) ;
- sur `released` : proposer la course à ses propres livreurs, comme aujourd'hui ;
- sur `delivered` : clôturer, et compter la livraison pour le relevé (partage 50/50).

### B3. Message `job.offer` (API 2)

```json
{
  "event": "job.offer",
  "sentAt": "…",
  "job": {
    "code": "ZD-TKAW-S2QT",
    "type": "parcel",
    "pickup":  { "address": "…", "latitude": 6.13, "longitude": 1.23 },
    "dropoff": { "address": "…", "latitude": 6.15, "longitude": 1.21 },
    "distanceKm": 3.2,
    "fee": 500,
    "cashToCollect": 0,
    "note": null
  }
}
```

Pas de nom ni de numéro dans l'offre. Ils arrivent dans la réponse de `accepter`.

À faire chez Asigame Live :

1. **Réglage livreur** « Recevoir aussi les commandes Zedeka » (à l'inscription et dans les réglages, décoché par défaut).
   Le livreur reste dans l'application Asigame Live, il ne change pas d'application.
2. À la réception d'une offre : la montrer aux livreurs en ligne qui ont coché, proches du retrait, avec la mention
   « Course Zedeka », le prix et la somme à encaisser.
3. Le livreur appuie sur « Accepter » → appel `POST /courses/{code}/accepter` avec son nom et son numéro.
   `409` : afficher « Course déjà prise ».
4. Pendant la course : envoyer la position (`/position`) et les statuts (`/statut`).
5. Afficher au livreur le numéro du support Zedeka pour cette course : +228 78 27 87 44.

### B4. Ce que Zedeka garde

- Les tarifs Zedeka pour ses courses.
- Le support client des courses Zedeka.
- Le même pourcentage sur la livraison qu'Asigame Live, partagé 50/50 dans les deux sens (taux **à confirmer**).

### B5. Pour tester

1. Zedeka crée le partenaire et donne la clé `zdk_…` et le secret `whsec_…` (une seule fois, par un canal privé).
2. Asigame Live donne `webhookUrl` et `offerUrl`.
3. Essai sur 2 ou 3 commandes, puis bilan avec Rachade.
