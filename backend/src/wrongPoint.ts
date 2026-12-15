// « Point de livraison faux » : le client a posé son point loin de l'endroit réel (par erreur, ou pour payer la
// petite tranche). Le livreur, arrivé au vrai lieu, le signale depuis sa course : le prix est recalculé par la
// route entre le retrait et sa position. Seulement à la hausse, et seulement quand le client n'a encore rien payé
// (espèces à la livraison) : la différence s'ajoute à ce que le livreur encaisse. Sinon, l'équipe est prévenue.
// Audit du 15 décembre 2026 : le point envoyé par l'application ne suffit plus. Il doit être à moins de
// WRONG_POINT_MAX_M de la dernière position du livreur reçue par le serveur (moins de 5 min), et une commande
// facturée à une entreprise ou déjà payée n'est jamais augmentée d'office : l'équipe décide.
import { kmBetween } from "./routing.js";

export const WRONG_POINT_MAX_M = 300;
export const WRONG_POINT_FRESH_MS = 5 * 60_000;

type Point = { latitude: number; longitude: number };

// Le point signalé est-il là où le serveur a vu le livreur en dernier ? Motif du refus, ou null.
export function positionProblem(here: Point, last: { lastLatitude: number | null; lastLongitude: number | null; lastLocationAt: Date | null } | null, now = new Date()): string | null {
  if (!last || last.lastLatitude == null || last.lastLongitude == null || !last.lastLocationAt || now.getTime() - last.lastLocationAt.getTime() > WRONG_POINT_FRESH_MS) {
    return "Position du livreur pas reçue récemment : le prix ne change pas, l'équipe est prévenue";
  }
  if (kmBetween(here, { latitude: last.lastLatitude, longitude: last.lastLongitude }) * 1000 > WRONG_POINT_MAX_M) {
    return "Le point signalé est loin de la position du livreur : le prix ne change pas, l'équipe est prévenue";
  }
  return null;
}

export type WrongPointOrder = {
  status: string;
  deliveryFee: number;
  total: number;
  paymentMethod: string;
  paymentStatus: string;
  flatRate: boolean;
  merchantId: string | null;
  payer: string | null;
  companyId?: string | null;
};

export type WrongPointResult =
  | { applied: true; deliveryFee: number; total: number; diff: number }
  | { applied: false; reason: string };

export function wrongPointPrice(o: WrongPointOrder, newFee: number): WrongPointResult {
  if (o.status !== "PICKED_UP") return { applied: false, reason: "Signalez le point faux pendant la livraison, après le ramassage" };
  if (newFee <= o.deliveryFee) return { applied: false, reason: "Le prix ne change pas : la distance réelle reste dans la même tranche" };
  if (o.companyId) return { applied: false, reason: "Commande facturée à une entreprise : le prix ne change pas, l'équipe est prévenue" };
  if (o.flatRate) return { applied: false, reason: "Colis au tarif boutique : le prix ne change pas, l'équipe est prévenue" };
  if (o.paymentMethod !== "CASH" || o.paymentStatus === "PAID") return { applied: false, reason: "Commande déjà payée : le prix ne change pas, l'équipe est prévenue" };
  const diff = newFee - o.deliveryFee;
  // Colis d'un marchand qui paie lui-même la livraison : le client ne paie pas plus, la boutique paie la différence
  // sur son reversement (frais de livraison plus élevés).
  const total = o.merchantId && o.payer === "SENDER" ? o.total : o.total + diff;
  return { applied: true, deliveryFee: newFee, total, diff };
}
