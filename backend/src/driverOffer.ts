import type { Prisma } from "@prisma/client";
import { cashDue } from "./driver.js";
import { depositCost, paidByDriverOnSite } from "./deposit.js";
import { kmBetween } from "./routing.js";

// Course proposée à un livreur, pas encore acceptée : vue réduite (audit du 15 décembre 2026). Avant, la
// proposition renvoyait toute la commande (numéros du client et du destinataire, adresse exacte, commission) à un
// livreur qui pouvait la refuser. Il voit de quoi décider : zone, distance, gain, lieu du retrait, espèces à
// encaisser, nombre d'articles. Numéros et adresse exacte arrivent une fois la course acceptée.

export const offerSelect = {
  id: true,
  code: true,
  type: true,
  pickupAt: true,
  distanceKm: true,
  deliveryFee: true,
  extraFee: true,
  driverEarning: true,
  paymentMethod: true,
  paymentStatus: true,
  total: true,
  companyId: true,
  fulfillment: true,
  restaurantId: true,
  // Pour le calcul de ce que le livreur paie au restaurant (restaurantPay), jamais renvoyés tels quels.
  subtotal: true,
  commission: true,
  discount: true,
  promoPayer: true,
  latitude: true,
  longitude: true,
  pickupLatitude: true,
  pickupLongitude: true,
  zone: { select: { name: true } },
  merchant: { select: { shopName: true } },
  restaurant: { select: { name: true, address: true, latitude: true, longitude: true, _count: { select: { deposits: true } } } },
  items: { select: { quantity: true } },
} satisfies Prisma.OrderSelect;

export type OfferOrderRow = Prisma.OrderGetPayload<{ select: typeof offerSelect }>;

type Point = { latitude: number; longitude: number };
const point = (lat: number | null | undefined, lng: number | null | undefined): Point | null => (lat != null && lng != null ? { latitude: lat, longitude: lng } : null);
const round1 = (n: number) => Math.round(n * 10) / 10;

export function offerView(o: OfferOrderRow, employment: "STAFF" | "FREELANCE" | null, driverAt: Point | null = null) {
  const from = o.restaurant ? point(o.restaurant.latitude, o.restaurant.longitude) : point(o.pickupLatitude, o.pickupLongitude);
  const to = point(o.latitude, o.longitude);
  // Distance de livraison : celle de la commande (par la route, base du prix), sinon à vol d'oiseau.
  const distanceKm = o.distanceKm ?? (from && to ? round1(kmBetween(from, to)) : null);
  return {
    id: o.id,
    code: o.code,
    type: o.type,
    pickupAt: o.pickupAt,
    zone: { name: o.zone.name },
    distanceKm,
    // Distance du livreur au retrait, calculée ici : la position exacte du retrait d'un colis n'est pas envoyée.
    pickupKm: from && driverAt ? round1(kmBetween(driverAt, from)) : null,
    fee: o.deliveryFee + o.extraFee,
    driverEarning: o.driverEarning,
    cashDue: cashDue(o),
    restaurantPay: paidByDriverOnSite(o, (o.restaurant?._count.deposits ?? 0) > 0, employment) ? depositCost(o) : 0,
    itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    // Retrait : un commerce (nom et adresse publics) ; un particulier, sans son adresse.
    pickup: o.restaurant ? { name: o.restaurant.name, area: o.restaurant.address } : { name: o.merchant?.shopName ?? "Particulier", area: null },
  };
}
