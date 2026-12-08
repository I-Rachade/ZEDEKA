import type { PrismaClient } from "@prisma/client";
import { parcelDeliveryFee, PARCEL_ZONE_ID, pricingMode, zoneForPoint, type Point } from "./delivery.js";
import { parcelRoadKm } from "./roadDistance.js";
import type { getSettings } from "./util.js";

type Settings = Awaited<ReturnType<typeof getSettings>>;

// Prix d'un colis, commun au formulaire public et à l'appli marchand. La zone se déduit de la position de
// livraison ; sans position ou hors des zones connues, « Zone à déterminer » (la répartition l'attribue).
// Le prix vient de la distance entre retrait et livraison, ou du prix de la zone selon les réglages.
// Plus de supplément selon le type ou le poids du colis (décision du 8 décembre 2026) : petit colis en moto,
// grand colis en tricycle (bientôt), au même prix de livraison.
export async function priceParcel(
  prisma: PrismaClient,
  settings: Settings,
  pickup: { latitude: number | null; longitude: number | null },
  drop: Point | null,
  _category: { surcharge: number; perKgFee: number },
  _weightKg: number,
) {
  const zoneId = (drop && (await zoneForPoint(prisma, drop))) || PARCEL_ZONE_ID;
  if (zoneId === PARCEL_ZONE_ID) await prisma.zone.upsert({ where: { id: PARCEL_ZONE_ID }, update: {}, create: { id: PARCEL_ZONE_ID, name: "Zone à déterminer", pricing: "DISTANCE", deliveryFee: 0, active: false } });
  const km = await parcelRoadKm(pickup, { latitude: drop?.latitude ?? null, longitude: drop?.longitude ?? null });
  const priceZone = zoneId === PARCEL_ZONE_ID ? null : await prisma.zone.findUnique({ where: { id: zoneId }, select: { id: true, name: true, deliveryFee: true } });
  const byZone = pricingMode(settings.parcelPricingMode) === "ZONE" && !!priceZone;
  return { zoneId, zoneName: priceZone?.name ?? "", km, byZone, fee: parcelDeliveryFee(settings, km, priceZone), extraFee: 0 };
}

// Total d'une commande, ce que le livreur encaisse en espèces à la livraison. Colis d'un marchand dont il paie
// lui-même la livraison : seulement le contre-remboursement (frais moins remise, retenus sur son reversement).
export function orderTotal(o: { subtotal: number; discount: number; deliveryFee: number; extraFee: number; merchantId?: string | null; payer?: string | null }): number {
  if (o.merchantId && o.payer === "SENDER") return o.subtotal;
  return o.subtotal - o.discount + o.deliveryFee + o.extraFee;
}

// Ce que Zedeka doit au marchand pour un colis livré : espèces reçues moins la livraison (frais moins remise).
// Destinataire qui paie la livraison : il reste le contre-remboursement. Négatif : le marchand doit les frais.
// Vente de sa boutique en ligne : même calcul, moins la part de Zedeka. Payée en entier, il reste le prix des
// articles moins la commission ; s'il manque des espèces à la livraison, le manque est retenu au marchand.
export function merchantNet(o: {
  cashCollected: number | null;
  total: number;
  deliveryFee: number;
  extraFee: number;
  discount: number;
  storeSale?: boolean;
  subtotal?: number;
  commission?: number;
}): number {
  const net = (o.cashCollected ?? o.total) - (o.deliveryFee + o.extraFee - o.discount);
  return o.storeSale ? net - (o.commission ?? 0) : net;
}
