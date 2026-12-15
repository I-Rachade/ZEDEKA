// Vente en live d'un marchand de colis (appli marchand) : le client écrit le code de son panier au WhatsApp de
// Zedeka, envoie sa position et son prénom ; le robot crée un colis du marchand vers lui, payé à la livraison
// (articles et livraison, en espèces au livreur). Décision de Rachade (12 déc. 2026, 9 h 05) : « Live pour les
// marchands ». Le colis part du point de ramassage du marchand ; il prépare lui-même les articles.
import type { PrismaClient } from "@prisma/client";
import { liveBuyerMatches, liveCommission, liveTermsOf, markLiveOrdered, merchantLiveCart, MERCHANT_PREFIX } from "./liveSale.js";
import { merchantFee, merchantParcelsThisMonth } from "./offers.js";
import { orderTotal, priceParcel } from "./parcel.js";
import { formatFcfa } from "./pricing.js";
import { createOrderWithCode, getSettings } from "./util.js";
import type { Notifier } from "./notify.js";
import type { LatLng } from "./whatsappBot.js";
import type { Placed } from "./whatsappFood.js";

export const merchantIdOf = (catalogId: string) => (catalogId.startsWith(MERCHANT_PREFIX) ? catalogId.slice(MERCHANT_PREFIX.length) : null);

type MerchantRow = { id: string; shopName: string; pickupLatitude: number | null; pickupLongitude: number | null };

async function deliveryPrice(prisma: PrismaClient, m: MerchantRow, drop: LatLng) {
  const settings = await getSettings(prisma);
  const normal = await priceParcel(prisma, settings, { latitude: m.pickupLatitude, longitude: m.pickupLongitude }, drop, { surcharge: 0, perKgFee: 0 }, 3);
  // Tarif boutique du marchand : au-delà des colis du mois prévus dans les réglages, prix fixe (jamais plus cher).
  const fee = merchantFee(normal.fee, await merchantParcelsThisMonth(prisma, m.id), settings);
  return { ...normal, fee, flatRate: fee !== normal.fee };
}

const merchantRow = (prisma: PrismaClient, id: string) =>
  prisma.merchant.findFirst({ where: { id, active: true, liveEnabled: true }, select: { id: true, shopName: true, pickupAddress: true, pickupLatitude: true, pickupLongitude: true, customerId: true, liveFeeMode: true, liveCommissionRate: true, liveMonthlyFee: true } });

// Prix de la livraison montré par le robot avant la confirmation.
export async function quoteMerchantLive(prisma: PrismaClient, merchantId: string, drop: LatLng): Promise<{ km: number | null; fee: number }> {
  const m = await merchantRow(prisma, merchantId);
  if (!m) return { km: null, fee: 0 };
  const p = await deliveryPrice(prisma, m, drop);
  return { km: p.km, fee: p.fee };
}

export type MerchantLivePlace = { code: string; customerName: string; customerPhone: string; drop: LatLng; note: string };

export async function placeMerchantLive(
  prisma: PrismaClient,
  merchantId: string,
  input: MerchantLivePlace,
  opts: { frontendOrigin: string; notifier?: Notifier | null },
  now = new Date(),
): Promise<Placed> {
  const m = await merchantRow(prisma, merchantId);
  if (!m) return { error: "La vente en live n'est plus active pour ce marchand" };
  let found;
  try {
    found = await merchantLiveCart(prisma, m.id, input.code, now);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!found) return { error: `Panier ${input.code} introuvable ou déjà commandé` };
  // Panier avec le numéro de l'acheteur : seul ce numéro le commande (audit du 15 décembre 2026).
  if (!liveBuyerMatches(found.cart.buyerPhone ?? null, input.customerPhone)) return { error: `Le panier ${input.code} est réservé au numéro laissé pendant le live` };
  const categories = await prisma.parcelCategory.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const category = categories.find((c) => /petit/i.test(c.name)) ?? categories[0];
  if (!category) return { error: "Aucune catégorie de colis active" };
  const price = await deliveryPrice(prisma, m, input.drop);
  const subtotal = found.priced.amount;
  const articles = found.priced.lines.map((l) => `${l.quantity} × ${l.name}${l.label ? ` (${l.label})` : ""}`).join(", ");
  const total = orderTotal({ subtotal, discount: 0, deliveryFee: price.fee, extraFee: price.extraFee, merchantId: m.id, payer: "RECIPIENT" });
  const order = await createOrderWithCode(prisma, {
    type: "PARCEL",
    merchantId: m.id,
    customerId: m.customerId,
    customerName: m.shopName,
    customerPhone: input.customerPhone,
    termsAcceptedAt: now,
    zoneId: price.zoneId,
    distanceKm: price.km,
    pickupAddress: m.pickupAddress,
    pickupLatitude: m.pickupLatitude,
    pickupLongitude: m.pickupLongitude,
    address: "Position envoyée sur WhatsApp",
    latitude: input.drop.latitude,
    longitude: input.drop.longitude,
    locationSource: "RECIPIENT",
    recipientName: input.customerName,
    recipientPhone: input.customerPhone,
    parcelCategoryId: category.id,
    weightKg: 3,
    parcelSize: "SMALL",
    note: `${input.note} · ${articles}`.slice(0, 300),
    merchantRef: input.code,
    // L'acheteur paie les articles et la livraison en espèces au livreur ; la commission du module est retenue au
    // marchand sur son reversement (src/parcel.ts, merchantNet).
    codAmount: subtotal,
    paymentMethod: "CASH",
    payer: "RECIPIENT",
    subtotal,
    deliveryFee: price.fee,
    flatRate: price.flatRate,
    extraFee: price.extraFee,
    total,
    commission: liveCommission(liveTermsOf(m), subtotal),
    source: "WHATSAPP",
  });
  await markLiveOrdered(prisma, found.cart.id, { id: order.id, code: order.code });
  void opts.notifier?.staff("ORDERS", {
    title: `Colis ${order.code} · ${m.shopName} (vente en live)`,
    body: `Ramassage : ${m.pickupAddress} · ${articles} · ${formatFcfa(total)} à encaisser`,
    url: "/admin/commandes",
    tag: `live-${order.id}`,
    alarm: true,
  });
  return { code: order.code, total, trackUrl: `${opts.frontendOrigin.replace(/\/$/, "")}/commande/${order.code}` };
}
