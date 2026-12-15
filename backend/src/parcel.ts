import type { PrismaClient } from "@prisma/client";
import { parcelDeliveryFee, PARCEL_ZONE_ID, zoneForPoint, type Point } from "./delivery.js";
import { parcelRoadKm } from "./roadDistance.js";
import type { getSettings } from "./util.js";

type Settings = Awaited<ReturnType<typeof getSettings>>;

// Prix d'un colis, commun au formulaire public et à l'appli marchand. La zone se déduit de la position de
// livraison ; sans position ou hors des zones connues, « Zone à déterminer » (la répartition l'attribue).
// Le prix vient seulement de la distance entre retrait et livraison (la zone sert à répartir les livreurs).
// Plus de supplément selon le type ou le poids du colis (décision du 8 décembre 2026) : petit colis en moto,
// grand colis en tricycle (bientôt), au même prix de livraison.
export async function priceParcel(
  prisma: PrismaClient,
  settings: Settings,
  pickup: { latitude: number | null; longitude: number | null },
  drop: Point | null,
  _category: { surcharge: number; perKgFee: number },
  _weightKg: number,
  // Retrait programmé : le supplément de nuit ou de week-end est celui de l'heure du retrait.
  pickupAt?: Date | null,
) {
  const zoneId = (drop && (await zoneForPoint(prisma, drop))) || PARCEL_ZONE_ID;
  if (zoneId === PARCEL_ZONE_ID) await prisma.zone.upsert({ where: { id: PARCEL_ZONE_ID }, update: {}, create: { id: PARCEL_ZONE_ID, name: "Zone à déterminer", pricing: "DISTANCE", deliveryFee: 0, active: false } });
  const km = await parcelRoadKm(pickup, { latitude: drop?.latitude ?? null, longitude: drop?.longitude ?? null });
  const priceZone = zoneId === PARCEL_ZONE_ID ? null : await prisma.zone.findUnique({ where: { id: zoneId }, select: { id: true, name: true, deliveryFee: true } });
  return { zoneId, zoneName: priceZone?.name ?? "", km, byZone: false, fee: parcelDeliveryFee(settings, km, pickupAt ?? new Date()), extraFee: 0 };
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
// Vente en live d'un marchand (src/liveMerchant.ts) : la commission du module est retenue de la même façon. Un colis
// ordinaire n'a pas de commission (0).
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
  return net - (o.commission ?? 0);
}
