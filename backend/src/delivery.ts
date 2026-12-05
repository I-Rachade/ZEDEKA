// Calculs de livraison : tarif au km des réglages, distance, annulation, part du livreur.
// Les zones ne fixent plus de prix : elles servent à placer les livreurs et à répartir les courses.
import type { PrismaClient } from "@prisma/client";

export type ZonePricingInput = {
  pricing: "FIXED" | "DISTANCE";
  deliveryFee: number;
  minFee: number | null;
  perKmFee: number | null;
  maxFee: number | null;
};

export type Point = { latitude: number; longitude: number };

// Distance à vol d'oiseau, en km.
export function distanceKm(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

// Arrondi aux 50 FCFA supérieurs, pour des prix faciles à rendre en monnaie.
const roundUp50 = (n: number) => Math.ceil(n / 50) * 50;

export function deliveryFee(zone: ZonePricingInput, km: number | null): number {
  if (zone.pricing === "FIXED" || km === null || !zone.perKmFee) return zone.deliveryFee;
  let fee = roundUp50(km * zone.perKmFee);
  if (zone.minFee !== null) fee = Math.max(fee, zone.minFee);
  if (zone.maxFee !== null) fee = Math.min(fee, zone.maxFee);
  return fee;
}

// Zone technique d'un colis qui attend la position du destinataire : cachée, remplacée à la réception de la position.
export const PARCEL_ZONE_ID = "parcels";

export type ParcelTariff = { parcelMinFee: number; parcelPerKmFee: number; parcelMaxFee: number };

// Colis : tarif au km des réglages (minimum, plafond si non nul). Sans point de livraison connu, le minimum.
export function parcelFee(t: ParcelTariff, km: number | null): number {
  return deliveryFee({ pricing: "DISTANCE", deliveryFee: t.parcelMinFee, minFee: t.parcelMinFee, perKmFee: t.parcelPerKmFee, maxFee: t.parcelMaxFee || null }, km);
}

export type FoodTariff = { foodMinFee: number; foodPerKmFee: number; foodMaxFee: number };

// Repas : tarif au km des réglages (minimum, plafond si non nul). Sans distance connue, le minimum.
export function foodFee(t: FoodTariff, km: number | null): number {
  return deliveryFee({ pricing: "DISTANCE", deliveryFee: t.foodMinFee, minFee: t.foodMinFee, perKmFee: t.foodPerKmFee, maxFee: t.foodMaxFee || null }, km);
}

// Mode de facturation de la livraison, choisi dans les réglages pour les repas, les colis et la Course Zed :
// GRID, grille par tranches de distance (27/11/2026 : 500 F jusqu'à 5 km, 1 000 F jusqu'à 10 km, 1 500 F au-delà) ;
// KM, tarif au km des réglages ; ZONE, prix fixe de la zone de livraison (écran Zones, repas et colis seulement).
export type PricingMode = "GRID" | "KM" | "ZONE";
// Sans valeur (anciens réglages, tests), le tarif au km. La base en ligne est réglée sur GRID (migration 0088).
export const pricingMode = (v: string | null | undefined): PricingMode => (v === "ZONE" ? "ZONE" : v === "GRID" ? "GRID" : "KM");

// Grille de prix par tranches de distance, commune aux repas, aux colis et à la Course Zed (réglages).
export type PriceGrid = {
  gridTier1Km?: number;
  gridTier1Fee?: number;
  gridTier2Km?: number;
  gridTier2Fee?: number;
  gridTier3Fee?: number;
  // Supplément de nuit et de week-end (contrat de livraison exclusif, annexe), en FCFA par course. 0 : aucun.
  nightSurcharge?: number;
  weekendSurcharge?: number;
  dayStartHour?: number;
  nightStartHour?: number;
};
export const GRID_DEFAULT = { gridTier1Km: 5, gridTier1Fee: 500, gridTier2Km: 10, gridTier2Fee: 1000, gridTier3Fee: 1500 };
export const priceGrid = (g: PriceGrid) => ({
  gridTier1Km: g.gridTier1Km ?? GRID_DEFAULT.gridTier1Km,
  gridTier1Fee: g.gridTier1Fee ?? GRID_DEFAULT.gridTier1Fee,
  gridTier2Km: g.gridTier2Km ?? GRID_DEFAULT.gridTier2Km,
  gridTier2Fee: g.gridTier2Fee ?? GRID_DEFAULT.gridTier2Fee,
  gridTier3Fee: g.gridTier3Fee ?? GRID_DEFAULT.gridTier3Fee,
});

// Prix de la grille : 1re tranche jusqu'à gridTier1Km inclus, 2e jusqu'à gridTier2Km inclus, 3e au-delà (le plafond).
// Sans distance connue, le prix de la 1re tranche (« dès »).
export function gridFee(g: PriceGrid, km: number | null, now = new Date()): number {
  const t = priceGrid(g);
  const base = km === null || km <= t.gridTier1Km ? t.gridTier1Fee : km <= t.gridTier2Km ? t.gridTier2Fee : t.gridTier3Fee;
  return base + timeSurcharge(g, now);
}

// Supplément selon le moment de la commande (heure de Lomé = UTC). Jour : de dayStartHour (8 h) à nightStartHour
// (20 h). Nuit : le reste. Week-end : samedi et dimanche. Une course de nuit le week-end paie le tarif de nuit
// (contrat de livraison exclusif). Les jours fériés ne sont pas connus de l'appli.
export function timeSurcharge(g: PriceGrid, now: Date): number {
  const night = g.nightSurcharge ?? 0;
  const weekend = g.weekendSurcharge ?? 0;
  if (night <= 0 && weekend <= 0) return 0;
  const h = now.getUTCHours();
  const isNight = h < (g.dayStartHour ?? 8) || h >= (g.nightStartHour ?? 20);
  if (isNight && night > 0) return night;
  const day = now.getUTCDay();
  if ((day === 0 || day === 6) && weekend > 0) return weekend;
  return 0;
}

// Zone de livraison retenue pour le prix : une vraie zone (pas la zone technique des colis en attente).
type PricedZone = { id: string; deliveryFee: number } | null | undefined;
const realZone = (z: PricedZone) => (z && z.id !== PARCEL_ZONE_ID ? z : null);

// Repas : au km, ou prix de la zone de livraison. Au prix de zone sans zone connue, le tarif au km sert de repli.
export function foodDeliveryFee(t: FoodTariff & PriceGrid & { foodPricingMode?: string | null }, km: number | null, zone?: PricedZone): number {
  const z = realZone(zone);
  const mode = pricingMode(t.foodPricingMode);
  if (mode === "GRID") return gridFee(t, km);
  return mode === "ZONE" && z ? z.deliveryFee : foodFee(t, km);
}

// Colis : au km, ou prix de la zone de livraison. Au prix de zone sans zone connue (position attendue,
// adresse écrite), le tarif au km sert de repli : le minimum, à confirmer.
export function parcelDeliveryFee(t: ParcelTariff & PriceGrid & { parcelPricingMode?: string | null }, km: number | null, zone?: PricedZone): number {
  const z = realZone(zone);
  const mode = pricingMode(t.parcelPricingMode);
  if (mode === "GRID") return gridFee(t, km);
  return mode === "ZONE" && z ? z.deliveryFee : parcelFee(t, km);
}

type MaybePoint = { latitude: number | null; longitude: number | null } | null | undefined;
const pointOf = (p: MaybePoint): Point | null => (p && p.latitude !== null && p.longitude !== null ? { latitude: p.latitude, longitude: p.longitude } : null);

// Repas : distance (arrondie à 0,1 km) entre le restaurant et le client. Une position inconnue est remplacée
// par le centre de sa zone (zone choisie par le client, zone du restaurant) ; sinon null, et le minimum s'applique.
export function foodDistanceKm(
  client: { point: MaybePoint; zone?: MaybePoint },
  restaurant: { point: MaybePoint; zone?: MaybePoint },
): number | null {
  const a = pointOf(client.point) ?? pointOf(client.zone);
  const b = pointOf(restaurant.point) ?? pointOf(restaurant.zone);
  if (!a || !b) return null;
  return Math.round(distanceKm(a, b) * 10) / 10;
}

// Colis : distance entre le retrait et la livraison (arrondie à 0,1 km), si les deux positions sont connues.
export function parcelDistanceKm(pickup: { latitude: number | null; longitude: number | null }, drop: { latitude: number | null; longitude: number | null }): number | null {
  if (pickup.latitude === null || pickup.longitude === null || drop.latitude === null || drop.longitude === null) return null;
  return Math.round(distanceKm(pickup as Point, drop as Point) * 10) / 10;
}

export function parcelExtraFee(category: { surcharge: number; perKgFee: number }, weightKg: number): number {
  return category.surcharge + roundUp50(Math.max(0, weightKg) * category.perKgFee);
}

export type CancellationRules = { freeCancellationMinutes: number; cancellationFeePercent: number };

// Statuts où l'annulation reste gratuite pendant le délai de grâce : le restaurant n'a pas commencé à cuisiner,
// le livreur n'a rien récupéré. Les mêmes règles sont écrites dans la politique d'annulation (RefundPolicy).
const FREE_CANCEL_STATUSES = ["PENDING", "CONFIRMED"];

// Frais retenus à l'annulation : gratuit pendant le délai de grâce, tant que le repas n'est pas en préparation
// et que le colis n'est pas récupéré ; sinon un pourcentage des frais de livraison. Ils ne sont retenus que sur
// une somme déjà payée à Zedeka (mobile money, ou espèces déjà encaissées) : une commande en espèces à la
// livraison annulée avant la remise ne coûte rien au client, et la commande n'affiche donc aucun frais.
export function cancellationFee(
  order: { createdAt: Date; status: string; deliveryFee: number; extraFee: number; paymentMethod?: string; paymentStatus?: string },
  rules: CancellationRules,
  now = new Date(),
): number {
  const paid = order.paymentMethod === "MOBILE_MONEY" || order.paymentStatus === "PAID";
  if (!paid) return 0;
  const minutes = (now.getTime() - order.createdAt.getTime()) / 60_000;
  if (FREE_CANCEL_STATUSES.includes(order.status) && minutes <= rules.freeCancellationMinutes) return 0;
  return Math.round(((order.deliveryFee + order.extraFee) * rules.cancellationFeePercent) / 100);
}

export function driverEarning(
  order: { type: "FOOD" | "PARCEL"; deliveryFee: number; extraFee: number },
  settings: { foodDriverCommission: number; parcelDriverCommission: number },
): number {
  const rate = order.type === "PARCEL" ? settings.parcelDriverCommission : settings.foodDriverCommission;
  return Math.round(((order.deliveryFee + order.extraFee) * rate) / 100);
}

// Zone d'une position : centre de zone le plus proche (à 15 km au plus), sinon zone du commerce le plus proche
// (à 3 km au plus), pour les zones dont l'admin n'a pas encore placé le centre.
export function nearestZone(
  p: Point,
  zones: { id: string; latitude: number | null; longitude: number | null }[],
  places: { zoneId: string | null; latitude: number | null; longitude: number | null }[],
): string | null {
  const closest = <T extends { latitude: number | null; longitude: number | null }>(list: T[], maxKm: number) => {
    let best: T | null = null;
    let bestKm = maxKm;
    for (const x of list) {
      if (x.latitude === null || x.longitude === null) continue;
      const km = distanceKm(p, { latitude: x.latitude, longitude: x.longitude });
      if (km <= bestKm) [best, bestKm] = [x, km];
    }
    return best;
  };
  return closest(zones, 15)?.id ?? closest(places.filter((r) => r.zoneId), 3)?.zoneId ?? null;
}

// Même recherche, sur les zones actives et les commerces en base.
export async function zoneForPoint(prisma: PrismaClient, p: Point): Promise<string | null> {
  const [zones, places] = await Promise.all([
    prisma.zone.findMany({ where: { active: true, id: { not: PARCEL_ZONE_ID } }, select: { id: true, latitude: true, longitude: true } }),
    prisma.restaurant.findMany({ where: { latitude: { not: null }, zone: { active: true } }, select: { zoneId: true, latitude: true, longitude: true } }),
  ]);
  return nearestZone(p, zones, places);
}
