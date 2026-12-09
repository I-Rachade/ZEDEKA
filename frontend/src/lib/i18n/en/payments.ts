// Paiement mobile money (Mixx by Yas, Flooz) : suivi de commande et finances de l'admin.
const en: Record<string, string> = {
  "Échoué": "Failed",
  "Pas encore branché : poser les secrets FEDAPAY_SECRET_KEY et FEDAPAY_WEBHOOK_SECRET, puis activer le mobile money dans les Réglages.":
    "Not connected yet: set the FEDAPAY_SECRET_KEY and FEDAPAY_WEBHOOK_SECRET secrets, then turn on mobile money in Settings.",
  "Compte réel : les versements envoient de l'argent.": "Live account: transfers send real money.",
  "Mode test : aucun argent réel.": "Test mode: no real money.",
  "Réseau auto": "Network (auto)",
  "Motif (ex. gains du 1er au 7 déc.)": "Reason (e.g. earnings Dec 1–7)",
  "Verser": "Send",
  "Versements envoyés": "Transfers sent",
  "Aucun versement pour l'instant.": "No transfers yet.",
  "Paiements reçus des clients": "Payments received from customers",
  "En attente": "Pending",
  "Non abouti": "Not completed",
  "Verser {amount} à {name} au {phone} ?": "Send {amount} to {name} at {phone}?",
  "Envoi depuis le compte marchand Zedeka": "Sent from the Zedeka merchant account",
  "Verser maintenant": "Send now",
  "Rien à payer à la livraison.": "Nothing to pay on delivery.",
  "Payer {amount} par mobile money": "Pay {amount} by mobile money",
  "Mode test : aucun argent réel n'est prélevé.": "Test mode: no real money is taken.",
  "Demande envoyée au {phone}. Validez-la sur votre téléphone avec votre code secret.": "Request sent to {phone}. Approve it on your phone with your PIN.",
  "Paiement non abouti. Réessayez, ou payez en espèces à la livraison.": "Payment not completed. Try again, or pay cash on delivery.",
  "Numéro mobile money": "Mobile money number",
  "Payer maintenant": "Pay now",
  "Sans paiement dans les 15 minutes, vous payez en espèces à la livraison.": "Without payment within 15 minutes, you pay cash on delivery.",
};
export default en;
