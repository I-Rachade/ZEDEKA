import { liveCommission, liveOrderTerms, markLiveOrdered } from "../liveSale.js";
import { tableBillPaidAt } from "../tableSession.js";
import { ON_SITE_ONLY } from "../onSiteOnly.js";
import { popularItemIds } from "../popularItems.js";
import { issueLiveTicket } from "../live.js";
import { afterCancelled, OPEN, statusUpdate } from "../orderFlow.js";
import { attachClaims, claimSlot, dropClaims } from "../usageClaim.js";
import { driverPhotoFor } from "../driverDocuments.js";
import { type NextFunction, type Request, type Response, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { DIRECT_VIA } from "../directOrders.js";
import { serveLabel, servedAt } from "../menuHours.js";
import { foodDeliveryFee, PARCEL_ZONE_ID, priceGrid, timeSurcharge, pricingMode, zoneForPoint } from "../delivery.js";
import { foodRoadKm, roadKmFrom } from "../roadDistance.js";
import { availability, parseHours } from "../openingHours.js";
import { foodDetails, formatFcfa, normalizeCode, optionGroups, priceOrder, whatsappMessage, whatsappUrl } from "../pricing.js";
import { fold } from "../customer.js";
import { cuisinesOf } from "../cuisines.js";
import { freeDeliveryCredits, isSponsored, plusActive, plusDiscount } from "../loyalty.js";
import { livePromoWhere, normalizeCode as normalizePromoCode, promoDiscount, promoLabel, promoUses } from "../promo.js";
import { createOrderWithCode, DuplicateOrderError, effectiveCommissionRate, firstError, getSettings, phone, zedekaWhatsapp } from "../util.js";
import { OutOfStock, takeStock } from "../stock.js";
import { linkedCustomerId } from "./customer.js";
import { priceParcel } from "../parcel.js";
import type { Notifier } from "../notify.js";
import { staffNewOrder } from "../restaurantReach.js";
import { answerReceipt, newReceiptKey, RECEIPT_KEY_HEADER, receiptAllowed, receiptState } from "../receipt.js";
import { HttpError } from "./adminWrite.js";
import { ownsOrder } from "../receiptAccess.js";
import { moduleOn, PARCEL_CLOSED } from "../services.js";
import { billingError } from "../companies.js";
import type { CatalogCache } from "../catalogCache.js";
import { scheduleError } from "../zed.js";
import { applyZone, isTableToken, tableAddress, zoneAvailability, zoneRules, type ZoneRule } from "../tables.js";
import { KIOSK_MODES, isKioskToken, kioskAddress, kioskDay, kioskScreen, kioskCustomerName, kioskDeviceLabel, nextKioskNumber, registerKioskDevice } from "../kiosk.js";
import { menuRelations, withShopAddons } from "../menuRelations.js";
import { ADDRESS_FROM_RECIPIENT, hashLocationToken, isTokenShape, issueLocationLink, locationLink, locationStatus } from "../locationRequest.js";

// mobileMoneyReady : fournisseur de paiement configuré (FedaPay). Absent (tests) : seul le réglage compte. Sans
// fournisseur, la commande mobile money ne pouvait ni être payée ni repasser en espèces (audit du 14 décembre 2026).
type Config = { zedekaWhatsapp: string; secret: string; notifier: Notifier; frontendOrigin: string; catalog?: CatalogCache; mobileMoneyReady?: boolean };

const coords = {
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
};

// Case « J'accepte les conditions… » : obligatoire, son heure est gardée comme preuve.
const TERMS_REQUIRED = "Acceptez les conditions générales et la politique de confidentialité pour continuer";
export const acceptTerms = z.literal(true, { error: TERMS_REQUIRED });

const customer = {
  acceptTerms,
  zoneId: z.string().min(1),
  customerName: z.string().trim().min(2).max(80),
  customerPhone: phone,
  note: z.string().trim().max(300).optional(),
  paymentMethod: z.enum(["CASH", "MOBILE_MONEY"]),
  // Envoi différé (hors ligne) : clé tirée par le téléphone, un second envoi ne crée pas de doublon.
  clientKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
  ...coords,
};

// Repas : comme pour les colis, le point de livraison est une position (la mienne, placée sur la carte, tirée d'un
// lien Google Maps, ou partagée par la personne livrée via un lien). La zone s'en déduit ; l'adresse écrite n'est
// plus qu'un repère facultatif. Une zone et une adresse écrite, sans position, restent acceptées (anciens écrans).
export const orderInput = z.object({
  ...customer,
  zoneId: z.string().optional(),
  restaurantSlug: z.string().min(1),
  fulfillment: z.enum(["DELIVERY", "PICKUP"]).default("DELIVERY"),
  address: z.string().trim().max(300).default(""),
  // Repas pour quelqu'un d'autre : clé de la demande de position, dont la réponse doit être arrivée.
  locationRequestKey: z.string().optional(),
  // Commande sur place : lien du QR code de la table. Numéro facultatif (le client est à table).
  tableToken: z.string().optional(),
  // Borne de commande du restaurant (src/kiosk.ts) : lien de la borne, sur place ou à emporter. Prénom facultatif.
  kioskToken: z.string().optional(),
  kioskMode: z.enum(KIOSK_MODES).default("A_EMPORTER"),
  // Tablette de borne qui passe la commande (son nom est copié sur la commande et imprimé sur le bon).
  kioskDeviceId: z.string().trim().max(40).optional(),
  // Venue du kit « Commandez chez nous » du commerce (affiche QR ou lien partagé) : plan 2027, module F.
  via: z.enum(DIRECT_VIA).optional(),
  customerName: z.string().trim().max(80),
  customerPhone: z.union([phone, z.literal("")]).optional(),
  // Panier d'une vente en live (src/liveSale.ts), repris par le robot WhatsApp : commission du module, panier commandé.
  liveCode: z.string().regex(/^ZK\d{4}$/).optional(),
  // Code promo saisi à la caisse (ou activé sur l'accueil) : la remise est recalculée ici.
  promoCode: z.string().trim().max(30).optional(),
  // Livraison offerte gagnée par le parrainage (client connecté) : la remise vaut les frais de livraison.
  useFreeDelivery: z.boolean().optional(),
  // Facturer à l'entreprise du client connecté (src/companies.ts) : rien à encaisser à la livraison.
  companyId: z.string().max(40).optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().min(1),
        quantity: z.number().int().min(1).max(50),
        variantId: z.string().optional(),
        addonIds: z.array(z.string()).max(20).optional(),
        units: z.number().int().min(1).max(50).optional(), // plat à composer : nombre de pièces (ex. 3 boules)
        choices: z.array(z.string().max(60)).max(10).optional(),
        note: z.string().trim().max(140).optional(), // instruction du client pour ce plat (ex. « sans oignon »)
      }),
    )
    .min(1, "Le panier est vide")
    .max(50, "Panier trop grand"),
}).superRefine((o, ctx) => {
  // Le prénom reste obligatoire, sauf à la borne (le numéro d'appel suffit).
  if (o.kioskToken === undefined && o.customerName.length < 2) ctx.addIssue({ code: "custom", path: ["customerName"], message: "au moins 2 caractère(s)" });
});

// Colis : pour le retrait comme pour la livraison, une adresse écrite ou une position suffit. Le prix vient de la
// distance entre les deux positions, au tarif des réglages ; la zone, obligatoire, se déduit de la position de livraison.
export const parcelInput = z
  .object({
    ...customer,
    // Jamais choisie par le client : déduite de la position.
    zoneId: z.string().optional(),
    pickupAddress: z.string().trim().max(300).default(""),
    pickupLatitude: z.number().min(-90).max(90).optional(),
    pickupLongitude: z.number().min(-180).max(180).optional(),
    address: z.string().trim().max(300).default(""),
    // Demande de position faite depuis le formulaire (clé de suivi), ou à faire après la commande.
    locationRequestKey: z.string().optional(),
    askRecipientLocation: z.boolean().default(false),
    recipientName: z.string().trim().min(2).max(80),
    recipientPhone: phone,
    // Qui paie : l'expéditeur, ou le destinataire en espèces à la livraison.
    payer: z.enum(["SENDER", "RECIPIENT"]).default("SENDER"),
    parcelCategoryId: z.string().min(1),
    weightKg: z.number().min(0).max(100),
    parcelSize: z.enum(["SMALL", "MEDIUM", "LARGE"]).optional(),
    // Retrait programmé (ISO) : jour et heure choisis par l'expéditeur ; absent, dès que possible.
    pickupAt: z.string().datetime({ offset: true }).optional(),
  })
  .refine((p) => p.pickupAddress.length >= 3 || (p.pickupLatitude !== undefined && p.pickupLongitude !== undefined), { message: "Indiquez l'adresse ou la position du retrait" })
  .refine((p) => p.address.length >= 3 || (p.latitude !== undefined && p.longitude !== undefined) || !!p.locationRequestKey || p.askRecipientLocation, {
    message: "Indiquez l'adresse ou la position du destinataire",
  });

const MOBILE_MONEY_OFF = "Le paiement mobile money n'est pas encore disponible : choisissez les espèces.";

const PARCEL_SIZE = { SMALL: "petit", MEDIUM: "moyen", LARGE: "grand" } as const;

// Données publiques qui changent rarement (zones, règles, catégories de colis) : gardées 60 s par le téléphone et par le
// point de présence Cloudflare (worker du site), puis resservies pendant 5 min le temps d'aller chercher la nouvelle version.
const PUBLIC_SHORT = "public, max-age=60, stale-while-revalidate=300";

// Lectures publiques sans paramètre de l'accueil, partagées par Express (ce fichier) et Hono (src/front.ts) : les deux
// renvoient exactement les mêmes données tant que la migration vers Hono n'est pas finie.
export type PublicReadsConfig = { zedekaWhatsapp: string; mobileMoneyReady?: boolean };
export const PUBLIC_SHORT_CACHE = PUBLIC_SHORT;

export function publicReads(prisma: PrismaClient, config: PublicReadsConfig) {
  const mobileMoneyOn = (settings: { mobileMoneyEnabled: boolean }) => settings.mobileMoneyEnabled && config.mobileMoneyReady !== false;
  return {
    async zones() {
      const zones = await prisma.zone.findMany({
        where: { active: true },
        orderBy: { name: "asc" },
        // deliveryFee : prix de la zone, appliqué quand les réglages facturent la livraison par zone.
        select: { id: true, name: true, latitude: true, longitude: true, deliveryFee: true },
      });
      return zones.filter((z) => z.id !== PARCEL_ZONE_ID);
    },
    // Règles d'annulation affichées aux clients.
    async policies() {
      const settings = await getSettings(prisma);
      return {
        freeCancellationMinutes: settings.freeCancellationMinutes,
        cancellationFeePercent: settings.cancellationFeePercent,
        mobileMoneyEnabled: mobileMoneyOn(settings),
        // Repas : tarif au km entre le restaurant et le client (centre de sa zone si sa position est inconnue),
        // ou prix de la zone de livraison (mode ZONE).
        foodPricing: { mode: pricingMode(settings.foodPricingMode), minFee: settings.foodMinFee, perKmFee: settings.foodPerKmFee, maxFee: settings.foodMaxFee || null, grid: { ...priceGrid(settings), surcharge: timeSurcharge(settings, new Date()) } },
        whatsapp: settings.zedekaWhatsapp.replace(/\D/g, "") || config.zedekaWhatsapp,
      };
    },
    parcelCategories() {
      return prisma.parcelCategory.findMany({
        where: { active: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, surcharge: true, perKgFee: true },
      });
    },
    // Offres de l'accueil (« Offres pour vous ») : codes actifs marqués « afficher sur l'accueil ».
    async homePromos() {
      const promos = await prisma.promo.findMany({
        where: { ...livePromoWhere(new Date()), showOnHome: true },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { code: true, title: true, kind: true, value: true, maxDiscount: true, minSubtotal: true, endsAt: true, restaurant: { select: { slug: true, name: true } } },
      });
      return promos.map((p) => ({ ...p, label: promoLabel(p) }));
    },
  };
}

// Liste des restaurants, frais de livraison et carte d'un restaurant, partagés par Express (publicRouter) et Hono
// (src/front.ts). Chaque fonction rend le statut et le corps JSON ; le cadre web ne fait que les envoyer.
export type Query = Record<string, unknown>;
export type Reply = { status: number; body: unknown; headers?: Record<string, string> };
export type CustomerHeaders = { authorization?: string };
export type RestaurantReadsConfig = { secret: string; catalog?: CatalogCache };

export function restaurantReads(prisma: PrismaClient, config: RestaurantReadsConfig) {
  const cached: CatalogCache = config.catalog ?? ((_key, load) => load());

  // Liste des restaurants pour l'application : ouverture, délai, frais (au km depuis la position du client, sinon
  // depuis le centre de sa zone), minimum,
  // et recherche sur le nom du restaurant et des plats. Filtrage en mémoire (quelques dizaines de restaurants),
  // ce qui permet d'ignorer accents et casse.
  async function list(query: Query) {
    const zoneId = typeof query.zoneId === "string" ? query.zoneId : "";
    const q = fold(typeof query.q === "string" ? query.q : "");
    const at = z.object({ latitude: z.coerce.number().min(-90).max(90), longitude: z.coerce.number().min(-180).max(180) }).safeParse(query);
    const client = at.success ? at.data : null;
    // Lectures de la base communes à tous les clients : gardées en mémoire quelques secondes (catalogCache.ts).
    // Frais, distances, ouverture et recherche sont calculés ensuite pour chaque visite.
    const [zones, settings, restaurants, ratings, shopPromos] = await cached("restaurants", () => Promise.all([
      prisma.zone.findMany({ where: { active: true, id: { not: PARCEL_ZONE_ID } }, select: { id: true, latitude: true, longitude: true, deliveryFee: true } }),
      getSettings(prisma),
      prisma.restaurant.findMany({
        // Les boutiques (commerces de type SHOP) ont leur rubrique : la liste des repas ne montre que les restaurants.
        where: { active: true, onlineOrders: true, kind: "RESTAURANT", menuItems: { some: { available: true, onSiteOnly: false } } },
        orderBy: { name: "asc" },
        select: {
          id: true,
          slug: true,
          name: true,
          address: true,
          logoUrl: true,
          zoneId: true,
          latitude: true,
          longitude: true,
          deliveryTimeMin: true,
          deliveryTimeMax: true,
          minOrderAmount: true,
          active: true,
          temporarilyClosed: true,
          closedUntil: true,
          openingHours: true,
          sponsoredUntil: true,
          // Première bannière image active : elle devient la photo de couverture du restaurant.
          banners: { where: { active: true, kind: "IMAGE" }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], take: 1, select: { url: true } },
          menuItems: { where: { available: true, onSiteOnly: false }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, category: true, price: true, imageUrl: true } },
        },
      }),
      // Notes laissées par les clients à la réception (1 à 5) : moyenne et nombre d'avis par restaurant.
      Promise.resolve()
        .then(() => prisma.order.groupBy({ by: ["restaurantId"], _avg: { restaurantRating: true }, _count: { restaurantRating: true }, where: { restaurantRating: { not: null } } }))
        .catch(() => []),
      // Remise propre à un restaurant (« -15 % ») : badge sur sa photo.
      Promise.resolve()
        .then(() => prisma.promo.findMany({ where: { ...livePromoWhere(new Date()), restaurantId: { not: null } }, select: { restaurantId: true, kind: true, value: true } }))
        .catch(() => []),
    ]));
    const badgeOf = new Map(shopPromos.map((p) => [p.restaurantId, p.kind === "PERCENT" ? `-${p.value} %` : p.kind === "FREE_DELIVERY" ? "Offerte" : `-${p.value} F`]));
    const ratingOf = new Map(ratings.map((g) => [g.restaurantId, { avg: Math.round((g._avg.restaurantRating ?? 0) * 10) / 10, count: g._count.restaurantRating }]));
    // Frais affichés : les frais exacts de la commande, selon la distance par la route entre la position du client
    // et le restaurant (même calcul qu'à la commande). Sans position du client : « dès » la 1re tranche. Pas de zone.
    const zone = zones.find((z) => z.id === zoneId);
    const restaurantPoint = (r: { latitude: number | null; longitude: number | null; zoneId: string | null }) => {
      const z = zones.find((x) => x.id === r.zoneId);
      const p = r.latitude !== null && r.longitude !== null ? r : z && z.latitude !== null && z.longitude !== null ? z : null;
      return p ? { latitude: p.latitude as number, longitude: p.longitude as number } : null;
    };
    const kms = client ? await roadKmFrom(client, restaurants.map(restaurantPoint)) : restaurants.map(() => null);
    const kmOf = new Map(restaurants.map((r, i) => [r.id, kms[i]]));
    const feeFor = (r: { id: string }) => {
      const km = kmOf.get(r.id) ?? null;
      return { deliveryFee: foodDeliveryFee(settings, km), feeFrom: km === null, distanceKm: km, tooFar: tooFarForFood(settings, km) };
    };

    const list = restaurants
      .map((r) => {
        const nameMatch = !q || fold(r.name).includes(q);
        const dishes = q ? r.menuItems.filter((m) => fold(m.name).includes(q) || fold(m.category).includes(q)) : [];
        if (!nameMatch && dishes.length === 0) return null;
        const categories = [...new Set(r.menuItems.map((m) => m.category))];
        return {
          slug: r.slug,
          name: r.name,
          address: r.address,
          logoUrl: r.logoUrl,
          latitude: r.latitude,
          longitude: r.longitude,
          deliveryTimeMin: r.deliveryTimeMin,
          deliveryTimeMax: r.deliveryTimeMax,
          minOrderAmount: r.minOrderAmount,
          categories,
          cuisines: cuisinesOf(r.menuItems),
          // Photo de la carte du restaurant sur l'accueil : sa bannière s'il en a ajouté une, sinon le premier plat qui a une photo.
          coverUrl: r.banners[0]?.url ?? r.menuItems.find((m) => m.imageUrl)?.imageUrl ?? null,
          rating: ratingOf.get(r.id) ?? null,
          promoBadge: badgeOf.get(r.id) ?? null,
          // Mise en avant payée (pub) : en tête des restaurants ouverts, badge « Sponsorisé ».
          sponsored: isSponsored(r.sponsoredUntil),
          availability: availability(r),
          sameZone: Boolean(zone && r.zoneId === zone.id),
          ...feeFor(r),
          dishes: dishes.slice(0, 3).map(({ category: _c, ...d }) => d),
        };
      })
      .filter((r) => r !== null)
      // Ouverts d'abord, les mis en avant en tête, puis ceux de la zone du client.
      .sort((a, b) => Number(b.availability.open) - Number(a.availability.open) || Number(b.sponsored) - Number(a.sponsored) || Number(b.sameZone) - Number(a.sameZone));
    return list;
  }

  // Frais exacts de livraison d'un restaurant jusqu'à la position du client (page du restaurant, caisse) : même
  // calcul que la commande, distance par la route, sans facteur de zone.
  async function deliveryFee(slug: string, query: Query): Promise<Reply> {
    const at = z.object({ latitude: z.coerce.number().min(-90).max(90), longitude: z.coerce.number().min(-180).max(180) }).safeParse(query);
    if (!at.success) return { status: 400, body: { error: "Position du client attendue" } };
    const [restaurant, settings] = await Promise.all([
      prisma.restaurant.findFirst({ where: { slug, active: true }, select: { latitude: true, longitude: true, zone: { select: { latitude: true, longitude: true } } } }),
      getSettings(prisma),
    ]);
    if (!restaurant) return { status: 404, body: { error: "Restaurant introuvable" } };
    const km = await foodRoadKm({ point: at.data }, { point: restaurant, zone: restaurant.zone });
    return { status: 200, body: { distanceKm: km, deliveryFee: foodDeliveryFee(settings, km), tooFar: tooFarForFood(settings, km), maxKm: settings.foodMaxKm || null } };
  }

  // headers : en-têtes de la requête, pour reconnaître un client connecté (Authorization).
  async function page(slug: string, query: Query, headers: CustomerHeaders): Promise<Reply> {
    const found = await cached(`restaurant:${slug}`, () => restaurantPage(slug));
    if (!found) return { status: 404, body: { error: "Restaurant introuvable" } };
    const { restaurant, stats, shopPromo } = found;
    const { id: _id, active: _a, temporarilyClosed: _t, closedUntil: _c, menuItems: allItems, ...rest } = restaurant;
    // Plats « sur place uniquement » (vin, etc.) : montrés seulement sur la carte ouverte depuis le QR code d'une table.
    const onSite = query.surPlace === "1";
    // Carte ouverte depuis une table rangée dans une zone (ex. Rooftop) : plats et prix de la zone, lus à chaque visite.
    const tableToken = onSite && isTableToken(query.table) ? query.table : null;
    const seat = tableToken
      ? await prisma.restaurantTable.findUnique({ where: { token: tableToken }, select: { restaurantId: true, zoneId: true, zone: { select: { name: true, openMode: true, openUntil: true, openingHours: true } } } }).catch(() => null)
      : null;
    const rules = await zoneRules(prisma, seat?.restaurantId === _id ? seat.zoneId : null).catch(() => new Map<string, ZoneRule>());
    // Choix du client : réponses disponibles dans values, épuisées dans off (grisées dans la fiche du plat).
    const menuItems = applyZone(onSite ? allItems : allItems.filter((m) => !m.onSiteOnly), rules).map((m) => ({ ...m, options: optionGroups(m.options) }));
    const rating = stats?._count.restaurantRating ? { avg: Math.round((stats._avg.restaurantRating ?? 0) * 10) / 10, count: stats._count.restaurantRating } : null;
    // Prix barrés seulement pour qui peut avoir la remise (audit du 15 décembre 2026) : code épuisé, ou réservé aux
    // comptes (perCustomer) pour un visiteur sans compte. Lu à chaque visite, hors du cache de la carte.
    const eligibility = shopPromo ? await promoEligibility(shopPromo, await linkedCustomerId(prisma, { headers }, config.secret)) : null;
    return { status: 200, body: {
      ...rest,
      menuItems,
      promo: shopPromo
        ? { code: shopPromo.code, title: shopPromo.title, label: promoLabel(shopPromo), kind: shopPromo.kind, value: shopPromo.value, maxDiscount: shopPromo.maxDiscount, minSubtotal: shopPromo.minSubtotal, endsAt: shopPromo.endsAt, perCustomer: shopPromo.perCustomer, ...eligibility }
        : null,
      // Couverture en haut de la page : la première bannière image du restaurant, sinon la photo du premier plat.
      coverUrl: restaurant.banners.find((b) => b.kind === "IMAGE")?.url ?? menuItems.find((m) => m.imageUrl)?.imageUrl ?? null,
      rating,
      openingHours: parseHours(restaurant.openingHours),
      // Ouvert ou fermé : recalculé à chaque visite (l'heure change, pas la carte). Depuis une table : l'ouverture de
      // sa zone (hors service, ou ouverte restaurant fermé).
      availability: seat?.restaurantId === _id ? zoneAvailability(restaurant, seat.zone) : availability(restaurant),
    } };
  }

  // La remise du restaurant vaut-elle pour ce visiteur ? maxUsesReached : plus aucune utilisation possible ;
  // eligible : ni épuisée, ni réservée à un compte que le visiteur n'a pas, ni déjà utilisée par lui.
  async function promoEligibility(p: { id: string; maxUses: number | null; perCustomer: number }, who: string | null) {
    const { uses, customerUses } = await promoUses(prisma, p.id, { customerId: who, phone: "" }).catch(() => ({ uses: 0, customerUses: 0 }));
    const maxUsesReached = p.maxUses !== null && uses >= p.maxUses;
    const eligible = !maxUsesReached && !(p.perCustomer > 0 && (!who || customerUses >= p.perCustomer));
    return { maxUsesReached, eligible };
  }

  // Carte d'un restaurant lue dans la base : la fiche, puis la note et la promotion en parallèle.
  async function restaurantPage(slug: string) {
    const restaurant = await prisma.restaurant.findFirst({
      where: { slug, active: true },
      select: {
        id: true,
        slug: true,
        name: true,
        address: true,
        logoUrl: true,
        latitude: true,
        longitude: true,
        zone: { select: { id: true, name: true } },
        deliveryTimeMin: true,
        deliveryTimeMax: true,
        minOrderAmount: true,
        active: true,
        onlineOrders: true,
        temporarilyClosed: true,
        closedUntil: true,
        openingHours: true,
        kind: true,
        shopCategory: true,
        banners: {
          where: { active: true },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          select: { id: true, kind: true, url: true, posterUrl: true, title: true, menuItemId: true },
        },
        menuItems: {
          where: { available: true },
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            category: true,
            name: true,
            description: true,
            price: true,
            imageUrl: true,
            imageUrls: true,
            options: true,
            requiredGroups: true, choiceLimits: true, unitName: true, minUnits: true,
            stock: true,
            onSiteOnly: true,
            serveDays: true,
            serveFrom: true,
            serveUntil: true,
            dishOfDay: true,
          },
        },
      },
    });
    if (!restaurant) return null;
    const [relations, stats, shopPromo] = await Promise.all([
      // Variantes et suppléments lus par restaurant : une carte de plus de 100 plats dépasserait la limite de D1.
      menuRelations(prisma, restaurant.id),
      // Note moyenne des clients (1 à 5) et nombre d'avis, sous le nom du restaurant.
      Promise.resolve()
        .then(() =>
          prisma.order.aggregate({ where: { restaurantId: restaurant.id, restaurantRating: { not: null } }, _avg: { restaurantRating: true }, _count: { restaurantRating: true } }),
        )
        .catch(() => null),
      // Promotion propre au restaurant : bandeau sous son nom, prix barrés quand c'est un pourcentage sans minimum.
      Promise.resolve()
        .then(() => prisma.promo.findFirst({ where: { ...livePromoWhere(new Date()), restaurantId: restaurant.id }, orderBy: { createdAt: "desc" } }))
        .catch(() => null),
    ]);
    const menuItems = restaurant.menuItems.map((m) => ({ ...m, ...relations.publicOf(m.id) }));
    // Plats les plus commandés (60 jours) : rubrique en tête de la page. En cas d'erreur, la page reste servie sans.
    const orderable = new Set(restaurant.menuItems.filter((m) => !m.onSiteOnly).map((m) => m.id));
    const popularIds = await popularItemIds(prisma, restaurant.id, orderable).catch(() => [] as string[]);
    return { restaurant: { ...restaurant, menuItems, popularIds }, stats, shopPromo };
  }

  return { list, deliveryFee, page };
}

// Suivi d'une commande (page de suivi, historique de l'appareil, lien partagé, clôture), partagé par Express
// (publicRouter) et Hono (src/front.ts). Lecture seule : les réponses du client (réception, annulation) restent dans
// publicRouter.
// headers : Authorization (client connecté) et la clé du reçu (X-Receipt-Key) de l'appareil qui a commandé.
export type OrderHeaders = { authorization?: string; receiptKey?: string };

export function orderTrackReads(prisma: PrismaClient, config: { secret: string }) {
  const customerId = (headers: OrderHeaders) => linkedCustomerId(prisma, { headers: { authorization: headers.authorization } }, config.secret);

  // Commandes passées sans compte depuis cet appareil (historique de l'appli) : un seul appel pour toutes, au lieu
  // d'un par commande. Mêmes informations que le suivi public par code, réduites au résumé de la liste.
  async function summaries(query: Query): Promise<Reply> {
    const codes = [...new Set(String(query.codes ?? "").split(",").map((c) => normalizeCode(c)).filter(Boolean))].slice(0, 10);
    if (!codes.length) return { status: 200, body: [] };
    const orders = await prisma.order.findMany({
      where: { code: { in: codes } },
      select: {
        code: true,
        type: true,
        status: true,
        total: true,
        createdAt: true,
        restaurant: { select: { name: true } },
        zone: { select: { name: true } },
        items: { select: { name: true, quantity: true } },
      },
    });
    return { status: 200, body: orders };
  }

  async function track(code: string): Promise<Reply> {
    const order = await prisma.order.findUnique({
      where: { code: normalizeCode(code) },
      select: {
        code: true,
        type: true,
        fulfillment: true,
        tableNumber: true,
        status: true,
        subtotal: true,
        discount: true,
        deliveryFee: true,
        extraFee: true,
        total: true,
        paymentMethod: true,
        paymentStatus: true,
        // Facturée à l'entreprise : rien à payer à la livraison (audit du 15 décembre 2026).
        companyId: true,
        createdAt: true,
        // Heures des étapes et livreur, pour la page de suivi (frise et heure d'arrivée estimée).
        confirmedAt: true,
        preparingAt: true,
        prepMinutes: true,
        readyAt: true,
        pickedUpAt: true,
        deliveredAt: true,
        handedOverAt: true,
        cancelledAt: true,
        // Retrait programmé (colis) et livreur réservé (proposition acceptée) pour « Livreur réservé : … à 16:30 ».
        pickupAt: true,
        assignments: { where: { status: "ACCEPTED" }, take: 1, select: { id: true } },
        driver: { select: { name: true, vehicle: true } },
        // Livreur d'un partenaire (Asigame Live) qui a pris la course : prénom seulement, comme pour nos livreurs.
        partnerLink: { select: { courierName: true } },
        restaurant: { select: { name: true, kind: true, deliveryTimeMin: true, deliveryTimeMax: true } },
        zone: { select: { name: true } },
        // Récapitulatif : code promo, distance du trajet, qui paie et type du colis (rien de personnel).
        promoCode: true,
        distanceKm: true,
        payer: true,
        parcelCategory: { select: { name: true } },
        items: { select: { name: true, variantName: true, addons: true, unitPrice: true, quantity: true } },
        refundDue: true,
        edits: { orderBy: { createdAt: "asc" }, select: { reason: true, changes: true, oldTotal: true, newTotal: true, refund: true, createdAt: true } },
        locationRequest: { select: { status: true, expiresAt: true } },
      },
    });
    if (!order) return { status: 404, body: { error: "Commande introuvable" } };
    // Seul le prénom du livreur est montré : la page est accessible avec le seul code.
    // État de la demande de position au destinataire, sans les coordonnées.
    const { locationRequest, parcelCategory, assignments, partnerLink, companyId, ...rest } = order;
    const externalCourierName = partnerLink?.courierName;
    const position = locationStatus(locationRequest, order.status, new Date());
    return { status: 200, body: { ...rest, billedToCompany: !!companyId, driverReserved: !!order.driver && assignments.length > 0, category: parcelCategory?.name ?? null, locationStatus: position, awaitingPosition: (position === "PENDING" || position === "DECLINED") && order.status === "PENDING", driver: order.driver ? { firstName: order.driver.name.split(" ")[0], vehicle: order.driver.vehicle } : externalCourierName ? { firstName: externalCourierName.split(" ")[0], vehicle: null } : null } };
  }

  // Clôture par le client : état, code à donner au livreur, confirmation de réception et notes.
  // Commande rattachée à un compte : seul ce compte voit le code et répond (le livreur connaît le code de la commande).
  async function receiptOrder(code: string, headers: OrderHeaders) {
    const order = await prisma.order.findUnique({ where: { code: normalizeCode(String(code)) }, include: { driver: { select: { name: true } }, restaurant: { select: { name: true } } } });
    if (!order) throw new HttpError(404, "Commande introuvable");
    const key = headers.receiptKey;
    // Ancienne commande sans compte ni clé : le code seul ne donne plus le détail (audit du 15 décembre 2026).
    const allowed = ownsOrder(order, order.customerId ? await customerId(headers) : null, key);
    return { order, allowed };
  }

  // Détail de la livraison pour la page de suivi : adresses, destinataire, colis, qui paie, plaque du livreur.
  // Réservé à qui a passé la commande (même règle que la clôture) : la page de suivi s'ouvre avec le seul code.
  // Ticket temps réel de la page de suivi (src/live.ts) : connaître le code suffit, comme pour lire le suivi.
  async function realtime(code: string): Promise<Reply> {
    const order = await prisma.order.findUnique({ where: { code: normalizeCode(code) }, select: { code: true } });
    if (!order) return { status: 404, body: { error: "Commande introuvable" } };
    return { status: 200, body: { ticket: issueLiveTicket(config.secret, [`order:${order.code}`]) }, headers: { "Cache-Control": "no-store" } };
  }

  async function details(code: string, headers: OrderHeaders): Promise<Reply> {
    const order = await prisma.order.findUnique({
      where: { code: normalizeCode(code) },
      select: {
        type: true,
        customerId: true,
        receiptKeyHash: true,
        customerName: true,
        customerPhone: true,
        address: true,
        note: true,
        distanceKm: true,
        pickupAddress: true,
        payer: true,
        locationSource: true,
        recipientName: true,
        recipientPhone: true,
        weightKg: true,
        parcelSize: true,
        parcelCategory: { select: { name: true } },
        status: true,
        latitude: true,
        longitude: true,
        pickupLatitude: true,
        pickupAt: true,
        pickupLongitude: true,
        restaurant: { select: { name: true, address: true, latitude: true, longitude: true } },
        driver: { select: { id: true, name: true, plate: true, vehicle: true, lastLatitude: true, lastLongitude: true, lastLocationAt: true } },
        partnerLink: { select: { courierName: true, latitude: true, longitude: true, locationAt: true } },
        storeSale: true,
      },
    });
    if (!order) return { status: 404, body: { error: "Commande introuvable" } };
    if (!ownsOrder(order, order.customerId ? await customerId(headers) : null, headers.receiptKey)) {
      return { status: 403, body: { error: "Détail visible depuis le compte qui a commandé" } };
    }
    const parcel = order.type === "PARCEL";
    return { status: 200, body: {
      sender: { name: order.customerName, phone: maskPhone(order.customerPhone) },
      pickupAddress: parcel && !order.storeSale ? order.pickupAddress : null,
      // Repas : le départ est le restaurant (« Depuis » du suivi) ; vente d'une boutique : la boutique.
      from: order.storeSale ? { name: order.customerName, address: order.pickupAddress ?? "" } : !parcel && order.restaurant ? { name: order.restaurant.name, address: order.restaurant.address } : null,
      address: order.address === ADDRESS_FROM_RECIPIENT ? null : order.address,
      note: order.note,
      distanceKm: order.distanceKm,
      recipient: parcel && !order.storeSale && order.recipientName ? { name: order.recipientName, phone: order.recipientPhone ? maskPhone(order.recipientPhone) : null } : null,
      locationSource: order.locationSource,
      payer: parcel && !order.storeSale ? order.payer : null,
      category: order.parcelCategory?.name ?? null,
      weightKg: order.weightKg,
      parcelSize: order.parcelSize,
      driverPlate: order.driver?.plate ?? null,
      // Carte du suivi : départ (restaurant ou retrait du colis), arrivée, et le livreur seulement pendant le trajet.
      map: {
        from: point(parcel ? order.pickupLatitude : order.restaurant?.latitude, parcel ? order.pickupLongitude : order.restaurant?.longitude),
        to: point(roughly(order.latitude), roughly(order.longitude)),
        driver:
          order.status === "PICKED_UP" && order.driver?.lastLocationAt && Date.now() - order.driver.lastLocationAt.getTime() < LIVE_MS
            ? { ...point(order.driver.lastLatitude, order.driver.lastLongitude)!, at: order.driver.lastLocationAt }
            : // Livreur du partenaire : dernière position envoyée par son application.
              order.status === "PICKED_UP" && !order.driver && order.partnerLink?.courierName && order.partnerLink.locationAt && Date.now() - order.partnerLink.locationAt.getTime() < LIVE_MS
              ? { ...point(order.partnerLink.latitude, order.partnerLink.longitude)!, at: order.partnerLink.locationAt }
              : null,
      },
      // Carte du livreur : prénom, véhicule, plaque, note moyenne et nombre de livraisons faites.
      // Photo de profil : lien signé, seulement tant que la livraison n'est pas finie.
      driver: order.driver
        ? {
            firstName: order.driver.name.split(" ")[0],
            vehicle: order.driver.vehicle,
            plate: order.driver.plate,
            photoUrl: OPEN.includes(order.status) ? await driverPhotoFor(prisma, config.secret, order.driver.id) : null,
            ...(await driverStats(order.driver.id)),
          }
        : order.partnerLink?.courierName
          ? { firstName: order.partnerLink.courierName.split(" ")[0], vehicle: null, plate: null, photoUrl: null }
          : null,
    } };
  }

  // Lien de suivi partagé (page ouverte avec le seul code, sans compte ni appli) : la carte du trajet et le livreur.
  // Pas de téléphone (ni du livreur ni du client), pas de messages, pas d'adresse écrite, pas de photo. Le point de
  // livraison est arrondi à environ 100 m : il situe le quartier, pas la porte. Seulement avec un code long
  // (ZD-XXXX-XXXX, impossible à deviner) : les anciens codes courts ne donnent rien ici. Seulement tant que la
  // livraison est en cours : une fois livrée ou annulée, plus de position.
  async function live(rawCode: string): Promise<Reply> {
    const code = normalizeCode(rawCode);
    if (!/^Z[A-Z]-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return { status: 404, body: { error: "Commande introuvable" } };
    const order = await prisma.order.findUnique({
      where: { code },
      select: {
        type: true,
        status: true,
        fulfillment: true,
        tableNumber: true,
        latitude: true,
        longitude: true,
        pickupLatitude: true,
        pickupLongitude: true,
        restaurant: { select: { latitude: true, longitude: true } },
        driver: { select: { id: true, name: true, plate: true, vehicle: true, lastLatitude: true, lastLongitude: true, lastLocationAt: true } },
        partnerLink: { select: { courierName: true, latitude: true, longitude: true, locationAt: true } },
      },
    });
    if (!order) return { status: 404, body: { error: "Commande introuvable" } };
    if (!OPEN.includes(order.status) || order.fulfillment === "PICKUP" || order.tableNumber != null) return { status: 200, body: { map: null, driver: null } };
    const parcel = order.type === "PARCEL";
    return { status: 200, body: {
      map: {
        from: point(parcel ? order.pickupLatitude : order.restaurant?.latitude, parcel ? order.pickupLongitude : order.restaurant?.longitude),
        to: point(roughly(order.latitude), roughly(order.longitude)),
        driver:
          order.status === "PICKED_UP" && order.driver?.lastLocationAt && Date.now() - order.driver.lastLocationAt.getTime() < LIVE_MS
            ? { ...point(order.driver.lastLatitude, order.driver.lastLongitude)!, at: order.driver.lastLocationAt }
            : // Livreur du partenaire : dernière position envoyée par son application.
              order.status === "PICKED_UP" && !order.driver && order.partnerLink?.courierName && order.partnerLink.locationAt && Date.now() - order.partnerLink.locationAt.getTime() < LIVE_MS
              ? { ...point(order.partnerLink.latitude, order.partnerLink.longitude)!, at: order.partnerLink.locationAt }
              : null,
      },
      driver: order.driver
        ? { firstName: order.driver.name.split(" ")[0], vehicle: order.driver.vehicle, plate: order.driver.plate, photoUrl: null, ...(await driverStats(order.driver.id)) }
        : order.partnerLink?.courierName
          ? { firstName: order.partnerLink.courierName.split(" ")[0], vehicle: null, plate: null, photoUrl: null }
          : null,
    } };
  }

  async function driverStats(driverId: string) {
    const [rated, deliveries] = await Promise.all([
      Promise.resolve()
        .then(() => prisma.order.aggregate({ where: { driverId, driverRating: { not: null } }, _avg: { driverRating: true }, _count: { driverRating: true } }))
        .catch(() => null),
      Promise.resolve()
        .then(() => prisma.order.count({ where: { driverId, status: "DELIVERED" } }))
        .catch(() => 0),
    ]);
    const rating = rated?._count.driverRating ? Math.round((rated._avg.driverRating ?? 0) * 10) / 10 : null;
    return { rating, deliveries };
  }

  async function receipt(code: string, headers: OrderHeaders): Promise<Reply> {
    try {
      const { order, allowed } = await receiptOrder(code, headers);
      const state = receiptState(order);
      return { status: 200, body: {
        state,
        allowed,
        // Sans compte : la réponse se fait depuis l'appareil qui a commandé.
        guest: !order.customerId,
        handedOverAt: order.handedOverAt,
        deliveryCode: allowed && order.status === "PICKED_UP" ? order.deliveryCode : null,
        driverFirstName: order.driver?.name.split(" ")[0] ?? null,
        hasDriver: !!order.driverId,
        restaurantName: order.type === "FOOD" ? (order.restaurant?.name ?? null) : null,
        driverRating: order.driverRating,
        restaurantRating: order.restaurantRating,
      } };
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
      throw e;
    }
  }

  return { summaries, track, realtime, details, live, receipt, receiptOrder };
}

// Création d'une commande de repas et d'un colis (POST /api/orders et /api/parcels), partagée par Express
// (publicRouter, robot WhatsApp) et Hono (src/front.ts). Le corps JSON est déjà lu ; headers : Authorization (client
// connecté) et la clé du reçu de l'appareil. Un envoi en double arrivé en même temps reçoit la commande déjà créée.
export type OrderCreationConfig = { zedekaWhatsapp: string; secret: string; notifier: Notifier; frontendOrigin: string; mobileMoneyReady?: boolean };

export function orderCreation(prisma: PrismaClient, config: OrderCreationConfig) {
  const mobileMoneyOn = (settings: { mobileMoneyEnabled: boolean }) => settings.mobileMoneyEnabled && config.mobileMoneyReady !== false;
  const customerId = (headers: OrderHeaders) => linkedCustomerId(prisma, { headers: { authorization: headers.authorization } }, config.secret);

  // Envoi déjà reçu avec cette clé (réponse perdue, ou envoi au retour du réseau répété) : on renvoie la commande
  // existante. Audit du 15 décembre 2026 : une nouvelle clé de reçu remplace l'ancienne seulement pour qui prouve
  // que la commande est la sienne, sinon on pourrait prendre le suivi d'un autre en devinant sa clé d'envoi.
  // Preuves : le même compte connecté ; la clé du reçu de cette commande (renvoyée telle quelle) ; ou une clé d'envoi
  // longue et aléatoire (celle de l'appli et du robot, impossible à deviner) sur une commande de moins de 24 h,
  // cas de la réponse perdue où le téléphone n'a jamais reçu sa clé. Sinon : le code seul, sans clé.
  async function alreadySent(clientKey: string | undefined, headers: OrderHeaders) {
    if (!clientKey) return null;
    const o = await prisma.order.findUnique({ where: { clientKey }, select: { id: true, code: true, total: true, tableNumber: true, kioskNumber: true, customerId: true, receiptKeyHash: true, createdAt: true } });
    if (!o) return null;
    const reply = { code: o.code, total: o.total, tableNumber: o.tableNumber, kioskNumber: o.kioskNumber, receiptKey: null as string | null, duplicate: true };
    if (o.customerId) return reply;
    const key = headers.receiptKey;
    if (key && o.receiptKeyHash && receiptAllowed(o, null, key)) return { ...reply, receiptKey: key };
    if (!freshRetry(clientKey, o.createdAt)) return reply;
    const guestKey = newReceiptKey();
    await prisma.order.update({ where: { id: o.id }, data: { receiptKeyHash: guestKey.hash } });
    return { ...reply, receiptKey: guestKey.key };
  }

  class AlreadySent extends Error {
    constructor(readonly reply: Awaited<ReturnType<typeof alreadySent>>) {
      super("Commande déjà reçue");
    }
  }

  // Création de la commande ; si le même envoi est arrivé deux fois en même temps, la seconde requête reçoit la
  // commande créée par la première (null : déjà répondu), au lieu d'une erreur 500.
  async function createOrderOnce(headers: OrderHeaders, clientKey: string | undefined, data: Parameters<typeof createOrderWithCode>[1]) {
    try {
      return await createOrderWithCode(prisma, data);
    } catch (e) {
      if (e instanceof DuplicateOrderError) throw new AlreadySent(await alreadySent(clientKey, headers));
      throw e;
    }
  }

  // Zone rattachée à une commande à emporter ou sur place (aucune livraison) : voir la route /orders.
  async function pickupZone(restaurant: { zoneId: string | null; latitude: number | null; longitude: number | null }) {
    const own = restaurant.zoneId ? await prisma.zone.findUnique({ where: { id: restaurant.zoneId } }) : null;
    if (own) return own;
    const near =
      restaurant.latitude !== null && restaurant.longitude !== null ? await zoneForPoint(prisma, { latitude: restaurant.latitude, longitude: restaurant.longitude }) : null;
    return (
      (near && (await prisma.zone.findUnique({ where: { id: near } }))) ??
      (await prisma.zone.findFirst({ where: { active: true, id: { not: PARCEL_ZONE_ID } } })) ??
      (await prisma.zone.findFirst())
    );
  }

  async function createFood(body: unknown, headers: OrderHeaders): Promise<Reply> {
    const parsed = orderInput.safeParse(body);
    if (!parsed.success) {
      return { status: 400, body: { error: firstError(parsed.error) } };
    }
    const input = parsed.data;
    const sent = await alreadySent(input.clientKey, headers);
    if (sent) {
      return { status: 200, body: sent };
    }
    const table =
      input.tableToken === undefined
        ? null
        : isTableToken(input.tableToken)
          ? await prisma.restaurantTable.findUnique({ where: { token: input.tableToken }, include: { restaurant: { select: { slug: true } }, zone: { select: { name: true, openMode: true, openUntil: true, openingHours: true } } } })
          : null;
    if (input.tableToken !== undefined && (!table || table.restaurant.slug !== input.restaurantSlug)) {
      return { status: 400, body: { error: "Ce QR code de table n'est plus valable : demandez-en un nouveau au restaurant." } };
    }
    const kiosk =
      input.kioskToken === undefined || table
        ? null
        : isKioskToken(input.kioskToken)
          ? await prisma.restaurant.findUnique({ where: { kioskToken: input.kioskToken }, select: { slug: true, kioskEnabled: true, kioskPayFirst: true } })
          : null;
    if (input.kioskToken !== undefined && !table && (!kiosk || !kiosk.kioskEnabled || kiosk.slug !== input.restaurantSlug)) {
      return { status: 400, body: { error: "Cette borne n'est plus active : demandez au comptoir." } };
    }
    // Borne : retrait au comptoir, payé au comptoir (espèces, ou mobile money encaissé par le restaurant).
    if (kiosk) {
      input.fulfillment = "PICKUP";
      input.paymentMethod = "CASH";
      input.useFreeDelivery = undefined;
      input.companyId = undefined;
    }
    // Sur place (table ou borne) : ni compte, ni numéro demandés.
    const onSite = !!table || !!kiosk;
    if (!onSite && !input.customerPhone) {
      return { status: 400, body: { error: "Numéro de téléphone invalide" } };
    }
    // Sur place : servie à la table, sans livreur, comme une commande à emporter.
    if (table) input.fulfillment = "PICKUP";
    const delivery = input.fulfillment === "DELIVERY";
    const now = new Date();
    const request =
      delivery && input.locationRequestKey
        ? isTokenShape(input.locationRequestKey)
          ? await prisma.locationRequest.findFirst({ where: { pollKeyHash: hashLocationToken(input.locationRequestKey), orderId: null, expiresAt: { gt: now } } })
          : null
        : undefined;
    if (request === null) {
      return { status: 400, body: { error: "Le lien de position a expiré : créez-en un nouveau, ou placez le point vous-même." } };
    }
    // Le repas ne peut pas attendre : la position demandée doit être arrivée avant la commande.
    const shared = request && request.status === "SHARED" && request.latitude !== null && request.longitude !== null ? { latitude: request.latitude, longitude: request.longitude } : null;
    if (request && !shared) {
      return { status: 400, body: { error: "La position n'a pas encore été partagée : attendez la réponse, ou placez le point vous-même." } };
    }
    const placed = input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude } : null;
    const drop = delivery ? (shared ?? placed) : null;
    if (delivery && !drop && (input.address.length < 5 || !input.zoneId)) {
      return { status: 400, body: { error: "Indiquez le point de livraison : votre position, un point sur la carte, un lien Google Maps, ou un lien envoyé à la personne livrée." } };
    }

    const [restaurant, settings] = await Promise.all([prisma.restaurant.findFirst({ where: { slug: input.restaurantSlug, active: true } }), getSettings(prisma)]);
    if (input.paymentMethod === "MOBILE_MONEY" && !mobileMoneyOn(settings)) {
      return { status: 400, body: { error: MOBILE_MONEY_OFF } };
    }
    if (!restaurant) {
      return { status: 404, body: { error: "Restaurant introuvable" } };
    }
    // Partenaire « sur place seulement » : seules les commandes depuis une table ou la borne passent.
    if (!onSite && restaurant.onlineOrders === false) {
      return { status: 403, body: { error: ON_SITE_ONLY } };
    }
    // Zone : celle du point de livraison, sinon celle choisie (anciens écrans), sinon celle du restaurant.
    const zoneIds = [drop && (await zoneForPoint(prisma, drop)), input.zoneId, restaurant.zoneId].filter((id): id is string => !!id);
    const zones = zoneIds.length ? await prisma.zone.findMany({ where: { id: { in: zoneIds }, active: true } }) : [];
    // À emporter ou sur place : aucune zone de livraison n'est demandée au client. La commande garde une zone pour
    // les statistiques : celle du restaurant (même désactivée), sinon la plus proche de lui, sinon une zone existante.
    const zone = zoneIds.map((id) => zones.find((z) => z.id === id)).find((z) => z !== undefined) ?? (delivery ? undefined : await pickupZone(restaurant));
    if (!zone) {
      return { status: 400, body: { error: "Zone de livraison inconnue" } };
    }
    // Commande depuis une table : ouverture de sa zone (une zone peut être hors service, ou ouverte restaurant fermé).
    const open = table ? zoneAvailability(restaurant, table.zone) : availability(restaurant);
    if (!open.open) {
      return { status: 409, body: { error: open.reason } };
    }
    // Vente en live : le panier doit être ouvert et de ce commerce ; sa commission remplace celle du commerce.
    const live = input.liveCode && !onSite ? await liveOrderTerms(prisma, restaurant, input.liveCode, now, input.customerPhone) : null;
    if (live && "error" in live) {
      return { status: 400, body: { error: live.error } };
    }

    const found = await prisma.menuItem.findMany({
      where: { restaurantId: restaurant.id, available: true, id: { in: input.items.map((i) => i.menuItemId) } },
      select: {
        id: true,
        name: true,
        price: true,
        variants: { select: { id: true, name: true, price: true } },
        addons: { where: { available: true }, select: { id: true, name: true, price: true, group: true } },
        options: true,
        requiredGroups: true, choiceLimits: true, unitName: true, minUnits: true,
        stock: true,
        onSiteOnly: true,
        serveDays: true,
        serveFrom: true,
        serveUntil: true,
      },
    });
    // Plat servi seulement certains jours ou à certaines heures (menu du jour) : refusé en dehors.
    const offHours = found.find((m) => !servedAt(m, new Date()));
    if (offHours) {
      return { status: 400, body: { error: `« ${offHours.name} » n'est pas servi maintenant (${serveLabel(offHours)}) : retirez-le du panier.` } };
    }
    // Table rangée dans une zone : plats retirés de cette zone refusés, prix de la zone (plat et variantes).
    const rules = await zoneRules(prisma, table?.zoneId);
    const notInZone = found.find((m) => rules.get(m.id)?.hidden);
    if (notInZone) {
      return { status: 400, body: { error: `« ${notInZone.name} » n'est pas proposé à votre table${table?.zone?.name ? ` (${table.zone.name})` : ""} : retirez-le du panier.` } };
    }
    const menuItems = applyZone(found, rules);
    // Plat « sur place uniquement » : seul un client assis à table (QR code) peut le commander.
    const onSiteItem = table || (kiosk && input.kioskMode === "SUR_PLACE") ? undefined : menuItems.find((m) => m.onSiteOnly);
    if (onSiteItem) {
      return { status: 400, body: { error: `« ${onSiteItem.name} » se commande seulement sur place, à table : retirez-le du panier.` } };
    }

    // Prix selon la distance par la route entre le restaurant et le point de livraison, sans facteur de zone.
    // Restaurant sans position : centre de sa zone. Point de livraison inconnu : la 1re tranche.
    const restaurantZone = zones.find((z) => z.id === restaurant.zoneId);
    const km = await foodRoadKm({ point: drop }, { point: restaurant, zone: restaurantZone });
    // Distance maximale des Réglages (audit du 15 décembre 2026) : un repas ne fait pas la traversée de Lomé.
    if (delivery && tooFarForFood(settings, km)) {
      return { status: 400, body: { error: tooFarMessage(settings.foodMaxKm, km!) } };
    }
    const fee = delivery ? foodDeliveryFee(settings, km) : 0;

    // Plats retirés de la carte depuis l'ajout au panier : leur nom dans le message d'erreur.
    const missing = input.items.map((i) => i.menuItemId).filter((id) => !menuItems.some((m) => m.id === id));
    const missingNames = missing.length
      ? new Map((await prisma.menuItem.findMany({ where: { id: { in: missing }, restaurantId: restaurant.id }, select: { id: true, name: true } }).catch(() => [])).map((m) => [m.id, m.name]))
      : undefined;
    let priced;
    try {
      priced = priceOrder(input.items, await withShopAddons(prisma, restaurant.id, menuItems, input.items), fee, missingNames);
    } catch (e) {
      return { status: 400, body: { error: (e as Error).message } };
    }

    // Le minimum de commande vaut pour la livraison et l'emporter, pas pour un client assis à table.
    if (!onSite && priced.subtotal < restaurant.minOrderAmount) {
      return { status: 400, body: { error: `Commande minimum : ${formatFcfa(restaurant.minOrderAmount)} (hors livraison)` } };
    }

    // Borne : tablette partagée, jamais rattachée au compte de quelqu'un.
    const owner = kiosk ? null : await customerId(headers);
    // Code promo : vérifié et calculé ici, quel que soit l'aperçu montré à la caisse.
    let promo: { id: string; code: string; payer: string; discount: number } | null = null;
    // Utilisations réservées (code promo, livraison offerte) : rendues si la commande n'est pas créée.
    const claims: string[] = [];
    const refuse = async (status: number, error: string | null): Promise<Reply> => {
      await dropClaims(prisma, claims);
      return { status, body: { error } };
    };
    if (input.promoCode) {
      const code = normalizePromoCode(input.promoCode);
      const rule = await prisma.promo.findUnique({ where: { code } });
      if (!rule) {
        return { status: 400, body: { error: "Code promo inconnu" } };
      }
      const uses = await promoUses(prisma, rule.id, { customerId: owner, phone: input.customerPhone ?? "" });
      const r = promoDiscount(rule, { subtotal: priced.subtotal, deliveryFee: priced.deliveryFee, restaurantId: restaurant.id, ...uses, signedIn: !!owner }, now);
      if ("error" in r) {
        return { status: 400, body: { error: r.error } };
      }
      // Remise payée par Zedeka : seulement quand Zedeka encaisse (livraison, ou paiement mobile money).
      if (zedekaPromoRefused(rule.payer, { onSite: !!table, fulfillment: input.fulfillment, paymentMethod: input.paymentMethod })) {
        return { status: 400, body: { error: PROMO_DELIVERY_ONLY } };
      }
      // Utilisation réservée avant la création (revue du 24 décembre 2026) : deux commandes envoyées en même temps ne
      // prennent pas toutes les deux un code « 1 par client » ou la dernière utilisation d'un code limité.
      const taken = await claimPromo(prisma, rule, uses, owner, now);
      if (!taken) {
        return { status: 409, body: { error: "Ce code vient d'être utilisé par une autre commande" } };
      }
      claims.push(...taken);
      promo = { id: rule.id, code: rule.code, payer: rule.payer, discount: r.discount };
    }
    // Livraison offerte : du parrainage d'abord, sinon payée en points de fidélité. Seulement en livraison, sans code
    // promo, s'il en reste une au compte.
    let referralCredit = false;
    let loyaltyRedeemed = 0;
    if (input.useFreeDelivery) {
      const credits = owner && !promo && !input.companyId && delivery && !table && priced.deliveryFee > 0 ? await freeDeliveryCredits(prisma, owner, settings) : null;
      const error = !owner
        ? "Connexion requise"
        : // Facturée à l'entreprise : le client ne paie pas la livraison, la livraison offerte serait perdue.
          input.companyId
          ? "La livraison offerte ne vaut pas pour une commande facturée à l'entreprise"
          : promo
          ? "La livraison offerte ne se cumule pas avec un code promo"
          : !credits
            ? "La livraison offerte vaut pour une commande livrée"
            : credits.total < 1
              ? "Vous n'avez pas de livraison offerte disponible"
              : null;
      if (error || !credits) {
        return refuse(400, error);
      }
      referralCredit = credits.referral > 0;
      if (!referralCredit) loyaltyRedeemed = credits.loyaltyCost;
      // Livraison offerte réservée avant la création : une seule commande la prend, même envoyée deux fois en même temps.
      const used = await prisma.order.count({ where: { customerId: owner!, status: { not: "CANCELLED" }, ...(referralCredit ? { referralCredit: true } : { loyaltyRedeemed: { gt: 0 } }) } });
      const left = referralCredit ? credits.referral : credits.loyalty;
      const key = await claimSlot(prisma, `FREE:${referralCredit ? "REF" : "PTS"}:${owner}`, used + 1, used + left, now);
      if (!key) {
        return refuse(409, "Votre livraison offerte vient d'être utilisée par une autre commande");
      }
      claims.push(key);
      promo = { id: "", code: referralCredit ? "PARRAINAGE" : "FIDELITE", payer: "ZEDEKA", discount: priced.deliveryFee };
    }
    // Zedeka+ : remise sur la livraison des abonnés, d'office, quand aucune autre remise ne s'applique.
    let plusApplied = false;
    if (!promo && owner && delivery && !table) {
      const member = await prisma.customer.findUnique({ where: { id: owner }, select: { plusUntil: true } });
      const off = plusActive(member?.plusUntil, now) ? plusDiscount(priced.deliveryFee, priced.subtotal, settings) : 0;
      if (off > 0) {
        plusApplied = true;
        promo = { id: "", code: "ZEDEKA+", payer: "ZEDEKA", discount: off };
      }
    }
    // Facturée à l'entreprise : client connecté, membre du compte, livraison, sous le plafond du mois.
    if (input.companyId) {
      const who = owner ? await prisma.customer.findUnique({ where: { id: owner }, select: { phone: true } }) : null;
      const error = !delivery || table ? "La facturation entreprise vaut pour une commande livrée" : await billingError(prisma, input.companyId, who?.phone ?? null, priced.total - (promo?.discount ?? 0), now);
      if (error) {
        return refuse(400, error);
      }
    }
    // Stock limité : retiré maintenant, rendu si la commande n'est pas créée (envoi en double, erreur).
    let restoreStock: () => Promise<void>;
    try {
      restoreStock = await takeStock(prisma, priced.lines, menuItems);
    } catch (e) {
      if (!(e instanceof OutOfStock)) {
        await dropClaims(prisma, claims);
        throw e;
      }
      return refuse(409, e.message);
    }
    // Sans compte : clé de suivi pour cet appareil seulement (voir receiptAllowed).
    const guestKey = owner ? null : newReceiptKey();
    const kioskNumber = kiosk ? await nextKioskNumber(prisma, restaurant.id, now) : null;
    // Borne nommée : son nom est copié (il reste lisible si la borne est retirée ou renommée ensuite).
    const kioskDevice =
      kiosk && input.kioskDeviceId
        ? await prisma.kioskDevice
            .findFirst({ where: { id: input.kioskDeviceId, restaurantId: restaurant.id }, select: { id: true, number: true, name: true } })
            .then((d) => (d ? { id: d.id, name: kioskDeviceLabel(d) } : null))
        : null;
    const order = await createOrderOnce(headers, input.clientKey, {
      type: "FOOD",
      customerId: owner,
      receiptKeyHash: guestKey?.hash ?? null,
      clientKey: input.clientKey ?? null,
      fulfillment: input.fulfillment,
      restaurantId: restaurant.id,
      zoneId: zone.id,
      customerName: kioskNumber !== null && input.customerName.length < 2 ? kioskCustomerName(kioskNumber) : input.customerName,
      customerPhone: input.customerPhone ?? "",
      termsAcceptedAt: now,
      tableNumber: table?.number ?? null,
      kioskNumber,
      kioskDeviceId: kioskDevice?.id ?? null,
      kioskDeviceName: kioskDevice?.name ?? null,
      via: table || kiosk ? null : (input.via ?? null),
      address: table
        ? tableAddress(table.number, restaurant.name, table.zone?.name)
        : kiosk
        ? kioskAddress(input.kioskMode, restaurant.name)
        : !delivery
        ? `À emporter chez ${restaurant.name}`
        : input.address || (request?.landmark ? `Repère : ${request.landmark}` : shared ? "Position partagée par la personne livrée" : "Position sur la carte"),
      latitude: drop?.latitude ?? null,
      longitude: drop?.longitude ?? null,
      locationSource: shared ? "RECIPIENT" : drop ? "SENDER" : null,
      distanceKm: km,
      note: [input.companyId ? "Facturée à l'entreprise : rien à encaisser" : null, input.note].filter(Boolean).join(" · ") || null,
      paymentMethod: input.companyId ? "CASH" : input.paymentMethod,
      companyId: input.companyId ?? null,
      subtotal: priced.subtotal,
      deliveryFee: priced.deliveryFee,
      discount: promo?.discount ?? 0,
      total: priced.total - (promo?.discount ?? 0),
      promoId: promo?.id || null,
      promoCode: promo?.code ?? null,
      promoPayer: promo?.payer ?? null,
      referralCredit,
      plusApplied,
      loyaltyRedeemed,
      // Sur place : commission obligatoire de 5 % seulement (décision du 22 décembre 2026), posée à la création.
      commission: onSite ? 0 : live ? liveCommission(live.terms, priced.subtotal) : Math.round((priced.subtotal * effectiveCommissionRate(restaurant.commissionRate)) / 100),
      items: { create: priced.lines },
    }).catch(async (e) => {
      await restoreStock();
      await dropClaims(prisma, claims);
      throw e;
    });
    await attachClaims(prisma, claims, order.id);

    // La demande de position suit la commande (coordonnées effacées 30 jours après la livraison, comme pour les colis).
    if (request) await prisma.locationRequest.update({ where: { id: request.id }, data: { orderId: order.id } });
    if (live) await markLiveOrdered(prisma, live.cartId, order);

    // Alarme chez le restaurant (et pour la répartition), même si son panneau est fermé.
    void config.notifier.push("restaurant", restaurant.id, {
      title: `Nouvelle commande ${order.code}`,
      body: `${formatFcfa(order.subtotal)} · ${table ? `table ${table.number}` : kioskNumber !== null ? `borne n° ${kioskNumber}${kioskDevice ? ` · ${kioskDevice.name}` : ""}` : input.fulfillment === "PICKUP" ? "à emporter" : zone.name}`,
      url: `/restaurant/commandes/${order.id}`,
      tag: `order-${order.id}`,
      alarm: true,
    });
    void staffNewOrder(prisma, config.notifier, restaurant.id, order, { title: `Commande ${order.code}`, body: `${restaurant.name} · ${formatFcfa(order.total)}`, url: `/admin/commandes/${order.id}`, tag: `order-${order.id}` });

    const message = whatsappMessage({
      ...order,
      title: `Restaurant : ${restaurant.name}${table ? ` (sur place, table ${table.number})` : kioskNumber !== null ? ` (borne n° ${kioskNumber}${kioskDevice ? `, ${kioskDevice.name}` : ""})` : input.fulfillment === "PICKUP" ? " (à emporter)" : ""}`,
      zoneName: [zone.name, km !== null ? `${km} km` : ""].filter(Boolean).join(", "),
      details: foodDetails(priced.lines),
    });
    return { status: 201, body: { code: order.code, total: order.total, tableNumber: order.tableNumber, kioskNumber: order.kioskNumber, kioskDeviceName: kioskDevice?.name ?? null, payBeforeKitchen: !!kiosk?.kioskPayFirst, discount: order.discount, subtotal: order.subtotal, receiptKey: guestKey?.key ?? null, whatsappUrl: whatsappUrl(await zedekaWhatsapp(prisma, config.zedekaWhatsapp), message) } };
  }

  async function createParcel(body: unknown, headers: OrderHeaders): Promise<Reply> {
    const parsed = parcelInput.safeParse(body);
    if (!parsed.success) {
      return { status: 400, body: { error: firstError(parsed.error) } };
    }
    const input = parsed.data;
    // Grand colis : il partira en tricycle, annoncé mais pas encore ouvert.
    if (input.parcelSize === "LARGE") {
      return { status: 400, body: { error: "Le grand colis (tricycle) arrive bientôt : pour l'instant, seuls les petits colis sont livrés." } };
    }
    const sent = await alreadySent(input.clientKey, headers);
    if (sent) {
      return { status: 200, body: sent };
    }
    // Module « Colis » coupé dans l'admin : plus de nouveaux colis, même si l'appli affichait encore le bouton.
    if (!(await moduleOn(prisma, "PARCEL"))) {
      return { status: 409, body: { error: PARCEL_CLOSED } };
    }
    const now = new Date();
    const [category, settings, request] = await Promise.all([
      prisma.parcelCategory.findFirst({ where: { id: input.parcelCategoryId, active: true } }),
      getSettings(prisma),
      input.locationRequestKey && isTokenShape(input.locationRequestKey)
        ? prisma.locationRequest.findFirst({ where: { pollKeyHash: hashLocationToken(input.locationRequestKey), orderId: null, expiresAt: { gt: now } } })
        : null,
    ]);
    if (!category) {
      return { status: 400, body: { error: "Catégorie de colis inconnue" } };
    }
    // Le destinataire paie en espèces, au livreur, à la livraison.
    const paymentMethod = input.payer === "RECIPIENT" ? "CASH" : input.paymentMethod;
    if (paymentMethod === "MOBILE_MONEY" && !mobileMoneyOn(settings)) {
      return { status: 400, body: { error: MOBILE_MONEY_OFF } };
    }
    if (input.locationRequestKey && !request) {
      return { status: 400, body: { error: "Le lien de position a expiré : demandez-en un nouveau, ou indiquez l'adresse." } };
    }
    const pickupAt = input.pickupAt ? new Date(input.pickupAt) : null;
    const wrongTime = pickupAt && scheduleError(pickupAt, now);
    if (wrongTime) {
      return { status: 400, body: { error: wrongTime } };
    }

    // Point de livraison : position déjà partagée par le destinataire, sinon celle placée ou collée par l'expéditeur.
    const shared = request?.status === "SHARED" && request.latitude !== null && request.longitude !== null ? { latitude: request.latitude, longitude: request.longitude } : null;
    const placed = input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude } : null;
    const drop = shared ?? placed;
    // En attente : demande au destinataire sans réponse, et ni point placé ni adresse pour livrer.
    const waiting = !drop && (!!request || input.askRecipientLocation);
    // Zone : déduite de la position de livraison. Sans position (attendue, ou adresse écrite seule), ou hors des zones
    // connues, « Zone à déterminer » : la répartition l'attribue.
    const { zoneId, zoneName, km, byZone, fee, extraFee } = await priceParcel(prisma, settings, { latitude: input.pickupLatitude ?? null, longitude: input.pickupLongitude ?? null }, drop, category, input.weightKg, pickupAt);
    // Adresse écrite sans les deux positions (et sans prix de zone) : tarif minimum, que Zedeka confirme.
    const priceToConfirm = km === null && !waiting && !byZone;
    const address = input.address || (request?.landmark ? `Repère : ${request.landmark}` : ADDRESS_FROM_RECIPIENT);
    const owner = await customerId(headers);
    const guestKey = owner ? null : newReceiptKey();
    const order = await createOrderOnce(headers, input.clientKey, {
      type: "PARCEL",
      distanceKm: km,
      customerId: owner,
      receiptKeyHash: guestKey?.hash ?? null,
      clientKey: input.clientKey ?? null,
      zoneId,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      termsAcceptedAt: now,
      pickupAddress: input.pickupAddress || "Position du retrait sur la carte",
      pickupLatitude: input.pickupLatitude ?? null,
      pickupLongitude: input.pickupLongitude ?? null,
      pickupAt,
      address,
      recipientName: input.recipientName,
      recipientPhone: input.recipientPhone,
      parcelCategoryId: category.id,
      weightKg: input.weightKg,
      parcelSize: input.parcelSize ?? null,
      latitude: drop?.latitude ?? null,
      longitude: drop?.longitude ?? null,
      locationSource: shared ? "RECIPIENT" : placed ? "SENDER" : null,
      note: input.note || null,
      paymentMethod,
      payer: input.payer,
      subtotal: 0,
      deliveryFee: fee,
      extraFee,
      total: fee + extraFee,
    });
    // La demande faite depuis le formulaire suit la commande : sans réponse, la commande l'attend (24 h au plus).
    // Point placé par l'expéditeur entre-temps : la demande ne compte plus.
    if (request) await prisma.locationRequest.update({ where: { id: request.id }, data: { orderId: order.id, ...(placed && !shared ? { status: "REVOKED" } : {}) } });

    // En attente de la position du destinataire : simple information, l'alarme sonnera à sa réception.
    const where = [
      pickupAt ? `retrait le ${pickupAt.toISOString().slice(8, 10)}/${pickupAt.toISOString().slice(5, 7)} à ${pickupAt.toISOString().slice(11, 16)}` : "",
      zoneName,
      km !== null ? `${km} km` : priceToConfirm ? "prix à confirmer (adresse écrite)" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    void config.notifier.staff("ORDERS", {
      title: `Colis ${order.code}`,
      body: waiting ? "En attente de la position du destinataire" : `${where ? `${where} · ` : ""}${formatFcfa(order.total)}`,
      url: `/admin/commandes/${order.id}`,
      tag: `order-${order.id}`,
      alarm: !waiting,
    });

    const message = whatsappMessage({
      ...order,
      title: `Colis : ${category.name}, ${input.weightKg} kg${input.parcelSize ? `, ${PARCEL_SIZE[input.parcelSize]}` : ""}`,
      zoneName: [zoneName, km !== null ? `${km} km` : "à confirmer"].filter(Boolean).join(", "),
      payer: input.payer,
      details: [
        `Retrait : ${order.pickupAddress}${pickupAt ? ` (le ${pickupAt.toISOString().slice(8, 10)}/${pickupAt.toISOString().slice(5, 7)} à ${pickupAt.toISOString().slice(11, 16)})` : ""}`,
        `Destinataire : ${input.recipientName}, ${input.recipientPhone}`,
        `Livraison : ${address}`,
      ],
    });
    // Ancien parcours (lien demandé à la commande) : lien renvoyé une seule fois, seule son empreinte est gardée.
    const link = !request && waiting ? await issueLocationLink(prisma, order.id, now) : null;
    return { status: 201, body: {
      code: order.code,
      total: order.total,
      receiptKey: guestKey?.key ?? null,
      breakdown: `${formatFcfa(fee)} + ${formatFcfa(extraFee)}`,
      whatsappUrl: whatsappUrl(await zedekaWhatsapp(prisma, config.zedekaWhatsapp), message),
      locationLink: link && locationLink(config.frontendOrigin, link.token, order, link.expiresAt),
      // Prix fixé à la réception de la position du destinataire ; d'ici là, la commande attend.
      awaitingPosition: waiting,
      priceToConfirm,
    } };
  }
  // Envoi en double arrivé en même temps que le premier : réponse de la commande déjà créée (voir createOrderOnce).
  // Sans réponse possible (pas de clé d'envoi), l'erreur remonte : 500, comme avant.
  const once = (create: (body: unknown, headers: OrderHeaders) => Promise<Reply>) => async (body: unknown, headers: OrderHeaders): Promise<Reply> => {
    try {
      return await create(body, headers);
    } catch (err) {
      if (err instanceof AlreadySent && err.reply) return { status: 200, body: err.reply };
      throw err;
    }
  };
  return { food: once(createFood), parcel: once(createParcel) };
}

export function publicRouter(prisma: PrismaClient, config: Config) {
  const mobileMoneyOn = (settings: { mobileMoneyEnabled: boolean }) => settings.mobileMoneyEnabled && config.mobileMoneyReady !== false;
  const router = Router();
  const cached: CatalogCache = config.catalog ?? ((_key, load) => load());

  const reads = publicReads(prisma, { zedekaWhatsapp: config.zedekaWhatsapp, mobileMoneyReady: config.mobileMoneyReady });

  router.get("/zones", async (_req, res) => {
    res.set("Cache-Control", PUBLIC_SHORT);
    res.json(await reads.zones());
  });

  router.get("/policies", async (_req, res) => {
    res.set("Cache-Control", PUBLIC_SHORT);
    res.json(await reads.policies());
  });

  router.get("/parcel-categories", async (_req, res) => {
    res.set("Cache-Control", PUBLIC_SHORT);
    res.json(await reads.parcelCategories());
  });

  const customerId = (req: Request) => linkedCustomerId(prisma, req, config.secret);
  const restaurants = restaurantReads(prisma, { secret: config.secret, catalog: config.catalog });
  const send = (res: Response, reply: Reply) => {
    if (reply.headers) res.set(reply.headers);
    res.status(reply.status).json(reply.body);
  };

  router.get("/restaurants", async (req, res) => {
    res.json(await restaurants.list(req.query));
  });
  router.get("/restaurants/:slug/delivery-fee", async (req, res) => {
    send(res, await restaurants.deliveryFee(req.params.slug, req.query));
  });
  router.get("/restaurants/:slug", async (req, res) => {
    send(res, await restaurants.page(req.params.slug, req.query, req.headers));
  });


  const creation = orderCreation(prisma, { zedekaWhatsapp: config.zedekaWhatsapp, secret: config.secret, notifier: config.notifier, frontendOrigin: config.frontendOrigin, mobileMoneyReady: config.mobileMoneyReady });
  router.post("/orders", async (req, res) => {
    send(res, await creation.food(req.body, orderHeaders(req)));
  });
  router.post("/parcels", async (req, res) => {
    send(res, await creation.parcel(req.body, orderHeaders(req)));
  });

  // Offres de l'accueil (« Offres pour vous ») : codes actifs marqués « afficher sur l'accueil ».
  router.get("/promos", async (_req, res) => {
    res.json(await reads.homePromos());
  });

  // Aperçu d'un code à la caisse : remise sur le panier en cours (la commande la recalcule).
  router.post("/promos/check", async (req, res) => {
    const parsed = z
      .object({
        code: z.string().trim().min(1).max(30),
        restaurantSlug: z.string().min(1),
        subtotal: z.number().int().min(0).max(10_000_000),
        deliveryFee: z.number().int().min(0).max(1_000_000).default(0),
        customerPhone: z.string().max(20).optional(),
        // Même règle qu'à la commande (audit du 15 décembre 2026) : un code payé par Zedeka est refusé à table ou en
        // retrait payé en espèces. Anciens écrans sans ces champs : livraison.
        fulfillment: z.enum(["DELIVERY", "PICKUP"]).default("DELIVERY"),
        paymentMethod: z.enum(["CASH", "MOBILE_MONEY"]).default("CASH"),
        onSite: z.boolean().default(false),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Code promo invalide" });
      return;
    }
    const { code, restaurantSlug, subtotal, deliveryFee, customerPhone, fulfillment, paymentMethod, onSite } = parsed.data;
    const [rule, restaurant] = await Promise.all([
      prisma.promo.findUnique({ where: { code: normalizePromoCode(code) } }),
      prisma.restaurant.findFirst({ where: { slug: restaurantSlug, active: true }, select: { id: true } }),
    ]);
    if (!rule || !restaurant) {
      res.status(404).json({ error: "Code promo inconnu" });
      return;
    }
    const who = await customerId(req);
    const uses = await promoUses(prisma, rule.id, { customerId: who, phone: customerPhone ?? "" });
    const r = promoDiscount(rule, { subtotal, deliveryFee, restaurantId: restaurant.id, ...uses, signedIn: !!who });
    if ("error" in r) {
      res.status(400).json({ error: r.error });
      return;
    }
    if (zedekaPromoRefused(rule.payer, { onSite, fulfillment, paymentMethod })) {
      res.status(400).json({ error: PROMO_DELIVERY_ONLY });
      return;
    }
    res.json({ code: rule.code, discount: r.discount, label: rule.title || promoLabel(rule), payer: rule.payer });
  });

  // QR code d'une table : restaurant et numéro, pour ouvrir la carte en mode « sur place ».
  router.get("/tables/:token", async (req, res) => {
    const table = isTableToken(req.params.token)
      ? await prisma.restaurantTable.findUnique({
          where: { token: req.params.token },
          select: {
            id: true,
            restaurantId: true,
            number: true,
            waiter: { select: { name: true, active: true } },
            zone: {
              select: {
                name: true,
                focus: true,
                bellSize: true,
                openMode: true,
                openUntil: true,
                openingHours: true,
                waiter: { select: { name: true, active: true } },
                services: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, name: true, hint: true, icon: true } },
              },
            },
            restaurant: { select: { slug: true, name: true, active: true, tableCallsEnabled: true, temporarilyClosed: true, closedUntil: true, openingHours: true } },
          },
        })
      : null;
    if (!table || !table.restaurant.active) {
      res.status(404).json({ error: "Table introuvable" });
      return;
    }
    // Serveur de la table, sinon de sa zone : le client sait qu'il en a un, sans son nom (2 janvier 2027).
    const waiter = [table.waiter, table.zone?.waiter].find((w) => w?.active);
    // Addition réglée : fin de la session du client à table (components/TableLock.tsx côté site).
    const billPaidAt = await tableBillPaidAt(prisma, table).catch(() => null);
    res.json({
      number: table.number,
      // Zone de la table (ex. « Rooftop »), affichée sur la carte ; absente sans zone.
      ...(table.zone?.name ? { zone: table.zone.name } : {}),
      restaurant: { slug: table.restaurant.slug, name: table.restaurant.name },
      calls: table.restaurant.tableCallsEnabled !== false,
      // Mise en avant de la zone (la carte ou le service), taille du bouton « Appeler », services de la zone.
      focus: table.zone?.focus === "SERVICE" ? "SERVICE" : "MENU",
      bellSize: table.zone?.bellSize ?? "SMALL",
      waiter: null,
      hasWaiter: !!waiter,
      services: table.zone?.services ?? [],
      // Ouverture de la table (zone, sinon restaurant) : fermée, ni commande ni appel.
      availability: zoneAvailability(table.restaurant, table.zone),
      billPaidAt,
    });
  });

  // Borne de commande : restaurant de la borne, pour ouvrir la carte en mode borne.
  router.get("/borne/:token", async (req, res) => {
    const r = isKioskToken(req.params.token)
      ? await prisma.restaurant.findUnique({ where: { kioskToken: req.params.token }, select: { slug: true, name: true, active: true, kioskEnabled: true, kioskPayFirst: true } })
      : null;
    if (!r || !r.active || !r.kioskEnabled) {
      res.status(404).json({ error: "Borne introuvable" });
      return;
    }
    res.json({ restaurant: { slug: r.slug, name: r.name }, payFirst: r.kioskPayFirst });
  });

  // Écran client (téléviseur au-dessus du comptoir) : numéros d'appel du jour, à payer, en préparation et prêts.
  // Seulement des numéros : ni prénom, ni plats, ni montant.
  router.get("/borne/:token/ecran", async (req, res) => {
    const r = isKioskToken(req.params.token)
      ? await prisma.restaurant.findUnique({ where: { kioskToken: req.params.token }, select: { id: true, name: true, active: true, kioskEnabled: true, kioskPayFirst: true } })
      : null;
    if (!r || !r.active || !r.kioskEnabled) {
      res.status(404).json({ error: "Borne introuvable" });
      return;
    }
    const start = new Date(`${kioskDay(new Date())}T00:00:00.000Z`);
    const orders = await prisma.order.findMany({
      where: { restaurantId: r.id, kioskNumber: { not: null }, createdAt: { gte: start }, status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] } },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: { kioskNumber: true, status: true, paymentStatus: true },
    });
    res.json({ restaurant: { name: r.name }, ...kioskScreen(orders, r.kioskPayFirst) });
  });

  // Restaurant d'un lien de borne actif, ou null (lien changé, arrêté, module éteint).
  const kioskRestaurant = async (token: string) => {
    const r = isKioskToken(token) ? await prisma.restaurant.findUnique({ where: { kioskToken: token }, select: { id: true, active: true, kioskEnabled: true } }) : null;
    return r && r.active && r.kioskEnabled ? r : null;
  };

  // Nouvelle tablette sur le lien de borne : elle reçoit un numéro et un nom (« Borne 2 », ou le nom tapé).
  router.post("/borne/:token/bornes", async (req, res) => {
    const r = await kioskRestaurant(req.params.token);
    if (!r) {
      res.status(404).json({ error: "Borne introuvable" });
      return;
    }
    const device = await registerKioskDevice(prisma, r.id, (req.body as { name?: unknown } | undefined)?.name);
    if (!device) {
      res.status(409).json({ error: "Trop de bornes pour ce restaurant : retirez-en une dans l'espace restaurant." });
      return;
    }
    res.status(201).json(device);
  });

  // Signe de vie d'une tablette (toutes les 2 min) : l'espace restaurant la voit en ligne, et elle reprend son nom s'il
  // a été changé. 404 : borne retirée par le restaurant, la tablette redemande son nom.
  router.post("/borne/:token/bornes/:id/ping", async (req, res) => {
    const r = await kioskRestaurant(req.params.token);
    const device = r ? await prisma.kioskDevice.findFirst({ where: { id: req.params.id, restaurantId: r.id }, select: { id: true } }) : null;
    if (!device) {
      res.status(404).json({ error: "Borne introuvable" });
      return;
    }
    res.json(await prisma.kioskDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() }, select: { id: true, number: true, name: true } }));
  });


  // Tarif des colis, pour afficher le prix dans le formulaire (même calcul que l'API).
  router.get("/parcel-pricing", async (_req, res) => {
    const s = await getSettings(prisma);
    res.json({ mode: pricingMode(s.parcelPricingMode), minFee: s.parcelMinFee, perKmFee: s.parcelPerKmFee, maxFee: s.parcelMaxFee || null, grid: { ...priceGrid(s), surcharge: timeSurcharge(s, new Date()) } });
  });

  // Zone d'une position (point placé, lien collé, position partagée), pour remplir le formulaire.
  router.get("/zones/locate", async (req, res) => {
    const p = z.object({ latitude: z.coerce.number().min(-90).max(90), longitude: z.coerce.number().min(-180).max(180) }).safeParse(req.query);
    const zoneId = p.success ? await zoneForPoint(prisma, p.data) : null;
    res.json({ zoneId });
  });

  const orders = orderTrackReads(prisma, { secret: config.secret });
  const orderHeaders = (req: Request): OrderHeaders => ({ authorization: req.headers.authorization, receiptKey: req.get(RECEIPT_KEY_HEADER) });
  const receiptOrder = (req: Request) => orders.receiptOrder(String(req.params.code), orderHeaders(req));
  router.get("/orders/summaries", async (req, res) => {
    send(res, await orders.summaries(req.query));
  });
  router.get("/orders/:code", async (req, res) => {
    send(res, await orders.track(req.params.code));
  });
  router.get("/orders/:code/realtime", async (req, res) => {
    send(res, await orders.realtime(req.params.code));
  });
  router.get("/orders/:code/details", async (req, res) => {
    send(res, await orders.details(req.params.code, orderHeaders(req)));
  });
  router.get("/orders/:code/live", async (req, res) => {
    send(res, await orders.live(req.params.code));
  });
  router.get("/orders/:code/receipt", async (req, res) => {
    send(res, await orders.receipt(req.params.code, orderHeaders(req)));
  });

  const rating = z.number().int().min(1, "Choisissez une note de 1 à 5").max(5);
  const receiptInput = z.discriminatedUnion("received", [
    z.object({ received: z.literal(true), driverRating: rating.optional(), restaurantRating: rating.optional(), comment: z.string().trim().max(500).optional() }),
    z.object({ received: z.literal(false), note: z.string().trim().min(3, "Dites-nous ce qui s'est passé").max(500) }),
  ]);

  router.post("/orders/:code/receipt", async (req, res) => {
    const parsed = receiptInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const { order, allowed } = await receiptOrder(req);
      if (!allowed) throw new HttpError(403, order.customerId ? "Connectez-vous avec le compte qui a passé la commande" : "Répondez depuis le téléphone qui a passé la commande");
      await answerReceipt(prisma, config.notifier, order, parsed.data);
      res.json({ ok: true, state: receiptState((await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))) });
    } catch (e) {
      if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });

  // Annulation par le client lui-même, depuis son suivi : seulement pendant l'annulation gratuite (délai des Réglages,
  // repas pas encore en préparation, colis pas encore récupéré), donc toujours sans frais. Au-delà, il écrit à
  // Zedeka (politique d'annulation). Réservé au compte ou à l'appareil qui a commandé ; une vente de boutique se
  // refuse côté boutique (stock), pas ici.
  router.post("/orders/:code/cancel", async (req, res) => {
    try {
      const { order, allowed } = await receiptOrder(req);
      // Ancienne commande sans compte ni clé d'appareil : n'importe qui avec le code pourrait l'annuler.
      if (!allowed) throw new HttpError(403, "Annulez depuis le compte ou le téléphone qui a commandé");
      if (order.storeSale) throw new HttpError(409, "Pour annuler une commande de boutique, écrivez à Zedeka");
      const settings = await getSettings(prisma);
      const minutes = (Date.now() - order.createdAt.getTime()) / 60_000;
      if (!["PENDING", "CONFIRMED"].includes(order.status) || minutes > settings.freeCancellationMinutes) {
        throw new HttpError(409, "L'annulation gratuite est passée : écrivez-nous sur WhatsApp avec le code de la commande");
      }
      const update = await statusUpdate(prisma, order, "CANCELLED", { reason: "Annulée par le client" });
      update.cancellationFee = 0;
      const { count } = await prisma.order.updateMany({ where: { id: order.id, status: order.status }, data: update as never });
      if (!count) throw new HttpError(409, "La commande vient de changer : rechargez la page");
      // Propositions retirées, stock rendu (une seule fois), paiement mobile money noté « à rembourser ».
      await afterCancelled(prisma, order.id, new Date(), config.notifier);
      if (order.restaurantId) {
        void config.notifier.push("restaurant", order.restaurantId, { title: `Commande ${order.code} annulée`, body: "Le client a annulé : ne la préparez pas.", url: `/restaurant/commandes/${order.id}`, tag: `order-${order.id}` });
      }
      void config.notifier.staff("ORDERS", { title: `Annulée par le client : ${order.code}`, body: order.restaurant?.name ?? "Colis", url: `/admin/commandes/${order.id}`, tag: `order-${order.id}` });
      res.json({ ok: true });
    } catch (e) {
      if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });

  // Suivi d'une commande passée sans compte : code + numéro de téléphone (client, expéditeur ou destinataire).
  router.post("/track", async (req, res) => {
    const parsed = z.object({ code: z.string().trim().min(4).max(20), phone: z.string().trim().min(8).max(20) }).safeParse(req.body);
    const tail = parsed.success ? parsed.data.phone.replace(/\D/g, "").slice(-8) : "";
    if (!parsed.success || tail.length < 8) {
      res.status(400).json({ error: "Indiquez le code de la commande et le numéro utilisé" });
      return;
    }
    const code = normalizeCode(parsed.data.code);
    const matches = (...phones: (string | null)[]) => phones.some((p) => p && p.replace(/\D/g, "").slice(-8) === tail);
    const order = await prisma.order.findUnique({ where: { code }, select: { code: true, type: true, customerPhone: true, recipientPhone: true } });
    if (order && matches(order.customerPhone, order.recipientPhone)) {
      res.json({ kind: order.type, code: order.code });
      return;
    }
    // Même réponse que le code existe ou non, pour ne pas révéler les codes.
    res.status(404).json({ error: "Aucune commande ne correspond à ce code et ce numéro" });
  });


  return router;
}

// Numéro à moitié masqué pour l'écran : indicatif, deux premiers et deux derniers chiffres.
// Position du livreur montrée au client tant qu'elle a moins de 10 minutes.
const LIVE_MS = 10 * 60_000;
// Coordonnée arrondie à 3 décimales (environ 100 m à Lomé) : assez pour la carte, pas pour retrouver une porte.
const roughly = (v: number | null | undefined) => (v === null || v === undefined ? v : Math.round(v * 1000) / 1000);
const point = (latitude: number | null | undefined, longitude: number | null | undefined) =>
  latitude != null && longitude != null ? { latitude, longitude } : null;

// Repas livré plus loin que la distance maximale des Réglages (0 : aucune limite). Distance inconnue : accepté, le
// prix est celui de la 1re tranche.
export function tooFarForFood(settings: { foodMaxKm?: number | null }, km: number | null): boolean {
  const max = settings.foodMaxKm ?? 0;
  return max > 0 && km !== null && km > max;
}
export const tooFarMessage = (max: number, km: number) =>
  `Trop loin pour la livraison : ce restaurant livre jusqu'à ${max} km, vous êtes à ${km.toLocaleString("fr-FR")} km. Choisissez un restaurant plus proche, ou le retrait sur place.`;

// Remise payée par Zedeka : seulement quand Zedeka encaisse (livraison, ou retrait payé par mobile money). Même règle
// à la caisse (aperçu /promos/check) et à la commande.
export const PROMO_DELIVERY_ONLY = "Ce code vaut pour la livraison, ou un retrait payé par mobile money";
export function zedekaPromoRefused(payer: string, o: { onSite: boolean; fulfillment: "DELIVERY" | "PICKUP"; paymentMethod: "CASH" | "MOBILE_MONEY" }): boolean {
  return payer !== "RESTAURANT" && (o.onSite || (o.fulfillment === "PICKUP" && o.paymentMethod === "CASH"));
}

// Clé d'envoi tirée au hasard par l'appli (k_ + 36 caractères) ou le robot (UUID) : assez longue pour ne pas se
// deviner. Les anciennes clés du robot (« wa » + numéro + heure) sont plus courtes et ne prouvent rien.
export const STRONG_CLIENT_KEY = 32;
// Code promo limité (par client, ou en tout) : la place de cette commande est réservée avant sa création. Renvoie les
// clés prises, ou null si une autre commande vient de prendre la dernière utilisation.
async function claimPromo(
  prisma: PrismaClient,
  rule: { id: string; perCustomer: number; maxUses: number | null },
  uses: { uses: number; customerUses: number },
  owner: string | null,
  now: Date,
): Promise<string[] | null> {
  const keys: string[] = [];
  if (rule.perCustomer > 0 && owner) {
    const key = await claimSlot(prisma, `PROMO:${rule.id}:${owner}`, uses.customerUses + 1, rule.perCustomer, now);
    if (!key) return null;
    keys.push(key);
  }
  if (rule.maxUses !== null) {
    const key = await claimSlot(prisma, `PROMO:${rule.id}`, uses.uses + 1, rule.maxUses, now);
    if (!key) {
      await dropClaims(prisma, keys);
      return null;
    }
    keys.push(key);
  }
  return keys;
}

export function freshRetry(clientKey: string, createdAt: Date, now = new Date()): boolean {
  return clientKey.length >= STRONG_CLIENT_KEY && now.getTime() - createdAt.getTime() < 24 * 60 * 60_000;
}

export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length < 6) return "••";
  const local = d.slice(-8);
  const prefix = d.length > 8 ? `+${d.slice(0, d.length - 8)} ` : "";
  return `${prefix}${local.slice(0, 2)} •• •• ${local.slice(-2)}`;
}
