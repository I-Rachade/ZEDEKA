// « Point de livraison faux » : le client a posé son point loin de l'endroit réel (par erreur, ou pour payer la
// petite tranche). Le livreur, arrivé au vrai lieu, le signale depuis sa course : le prix est recalculé par la
// route entre le retrait et sa position. Seulement à la hausse, et seulement quand le client n'a encore rien payé
// (espèces à la livraison) : la différence s'ajoute à ce que le livreur encaisse. Sinon, l'équipe est prévenue.

export type WrongPointOrder = {
  status: string;
  deliveryFee: number;
  total: number;
  paymentMethod: string;
  paymentStatus: string;
  flatRate: boolean;
  merchantId: string | null;
  payer: string | null;
};

export type WrongPointResult =
  | { applied: true; deliveryFee: number; total: number; diff: number }
  | { applied: false; reason: string };

export function wrongPointPrice(o: WrongPointOrder, newFee: number): WrongPointResult {
  if (o.status !== "PICKED_UP") return { applied: false, reason: "Signalez le point faux pendant la livraison, après le ramassage" };
  if (newFee <= o.deliveryFee) return { applied: false, reason: "Le prix ne change pas : la distance réelle reste dans la même tranche" };
  if (o.flatRate) return { applied: false, reason: "Colis au tarif boutique : le prix ne change pas, l'équipe est prévenue" };
  if (o.paymentMethod !== "CASH" || o.paymentStatus === "PAID") return { applied: false, reason: "Commande déjà payée : le prix ne change pas, l'équipe est prévenue" };
  const diff = newFee - o.deliveryFee;
  // Colis d'un marchand qui paie lui-même la livraison : le client ne paie pas plus, la boutique paie la différence
  // sur son reversement (frais de livraison plus élevés).
  const total = o.merchantId && o.payer === "SENDER" ? o.total : o.total + diff;
  return { applied: true, deliveryFee: newFee, total, diff };
}
