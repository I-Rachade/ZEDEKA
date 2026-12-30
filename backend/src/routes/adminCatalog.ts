import { releaseMotorbike } from "../fleet.js";
import { noteStockEdit, updateMenuItem } from "../menuStock.js";
import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { hashPin, newPinInput, PIN_CLEAR, RESTAURANT_SECRETS, withoutPin } from "../pin.js";
import { pushByRestaurant, REACH_SELECT, reachOf } from "../restaurantReach.js";
import { DEPUTY_LOCKED_DRIVER_FIELDS, DIRECTOR_DRIVER_FIELDS, DIRECTOR_RESTAURANT_MONEY_FIELDS, isDeputy, isDirector, lockedFieldsChanged, staffName } from "../team.js";
import { z } from "zod";
import { HHMM, SERVE_DAYS } from "../menuHours.js";
import { parseSignupRules, signupRulesInput } from "../driverSignup.js";
import type { FileStore } from "../storage.js";
import { rawImage, storeMenuImage } from "./menuImages.js";
import { PARCEL_ZONE_ID } from "../delivery.js";
import { OPEN } from "../orderFlow.js";
import { depositBalance } from "../deposit.js";
import { formatFcfa } from "../pricing.js";
import { openingHoursInput } from "../openingHours.js";
import { issueRestaurantLink, restaurantLocationLink, restaurantLocationState } from "../locationRequest.js";
import { getSettings, MIN_COMMISSION_RATE, optionalEmail, phone, webUrl } from "../util.js";
import { payoutPhoneInput } from "../customer.js";
import { HttpError, write } from "./adminWrite.js";
import { invalidateServices } from "../services.js";
import { menuOrderInput, saveMenuOrder } from "../menuOrder.js";
import { CATEGORY_KEYS, STORE_CATEGORIES } from "../store.js";
import { tablesRouter } from "../tables.js";
import { monthStart, planFee, PLANS, proAdvised } from "../offers.js";
import { deleteDriverAccount, eraseVendorApplication } from "../accountDeletion.js";
import { radiusInput } from "../deliveryRadius.js";
import { menuRelations } from "../menuRelations.js";

const slug = z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "minuscules, chiffres et tirets");
const amount = z.number().int().min(0).max(1_000_000);
const url = webUrl.nullable();
const optionalId = z.string().min(1).nullable();

const restaurantInput = z.object({
  slug,
  name: z.string().trim().min(2),
  phone,
  address: z.string().trim().min(2),
  // Numéro mobile money pour les reversements des relevés.
  payoutPhone: payoutPhoneInput.default(null),
  // Taux réglé. Toute commande paie au moins 5 % (commission obligatoire du 22 décembre 2026, src/util.ts), même si
  // un ancien commerce garde ici un taux plus bas.
  commissionRate: z.number().int().min(0).max(50).default(MIN_COMMISSION_RATE),
  subscriptionFee: z.number().int().min(0).max(1_000_000).nullable().optional(),
  // Palier d'abonnement : en changer applique son prix des réglages (sauf prix saisi à la main).
  plan: z.enum(PLANS).default("ESSENTIEL"),
  active: z.boolean().default(true),
  // Partenaire « sur place seulement » (false) : pas de commande en ligne ni de livraison, tout le reste marche.
  onlineOrders: z.boolean().default(true),
  zoneId: optionalId.default(null),
  deliveryTimeMin: z.number().int().min(5).max(180).default(20),
  deliveryTimeMax: z.number().int().min(5).max(240).default(40),
  // Achat minimum (FCFA, hors livraison) : réglable par l'équipe comme par le gérant.
  minOrderAmount: z.number().int().min(0).max(1_000_000).default(0),
  logoUrl: url.default(null),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  openingHours: openingHoursInput.default([]),
  // Type de commerce : restaurant (par défaut) ou boutique, avec sa catégorie (mode, beauté…).
  kind: z.enum(["RESTAURANT", "SHOP"]).default("RESTAURANT"),
  shopCategory: z.enum(CATEGORY_KEYS).nullable().default(null),
  // Articles ajoutés par le commerce masqués jusqu'à la vérification de l'équipe.
  reviewNewItems: z.boolean().default(false),
  // Nouveautés : le commerce publie lui-même ses vidéos (10 au plus) depuis son espace.
  reelsEnabled: z.boolean().default(false),
  // Modules en option (src/modules.ts) : borne, caisse comptoir, réservations, tablette d'avis.
  kioskEnabled: z.boolean().default(false),
  counterEnabled: z.boolean().default(false),
  reservationsEnabled: z.boolean().default(false),
  feedbackEnabled: z.boolean().default(false),
  // Commande WhatsApp : le robot propose ce commerce, ses plats et leurs photos (après l'accord écrit du commerce).
  whatsappEnabled: z.boolean().default(false),
  // Vente en live (src/liveSale.ts) : module et tarif (commission sur les ventes du live, ou forfait mensuel).
  liveEnabled: z.boolean().default(false),
  liveFeeMode: z.enum(["COMMISSION", "FIXED"]).default("COMMISSION"),
  liveCommissionRate: z.number().int().min(0).max(50).default(10),
  liveMonthlyFee: z.number().int().min(0).max(1_000_000).nullable().default(null),
  // Stock des articles vendus (page Stock) : entrées, pertes, inventaire, alertes.
  stockEnabled: z.boolean().default(false),
  // Stock de cuisine (ingrédients : huile, œufs, farine…), src/kitchenStock.ts.
  kitchenStockEnabled: z.boolean().default(false),
  // Montres des serveurs (src/watches.ts) : appels des tables au poignet.
  watchesEnabled: z.boolean().default(false),
});

// Bannière en haut de la page d'un commerce (image, ou vidéo avec son image d'attente).
export const MAX_BANNERS = 8;
export const bannerInput = z.object({
  kind: z.enum(["IMAGE", "VIDEO"]).default("IMAGE"),
  url: webUrl,
  posterUrl: url.default(null),
  title: z.string().trim().max(80).default(""),
  menuItemId: optionalId.default(null),
  active: z.boolean().default(true),
});

// Création : la position est obligatoire. L'admin la place sur la carte, ou la demande au gérant par un lien ;
// dans ce cas le restaurant reste masqué aux clients jusqu'à ce qu'elle arrive.
const newRestaurantInput = restaurantInput.extend({
  requestLocation: z.boolean().default(false),
  commissionRate: z.number().int().min(MIN_COMMISSION_RATE, `Commission minimum : ${MIN_COMMISSION_RATE} %`).max(50).default(MIN_COMMISSION_RATE),
});

const NO_POSITION = "Placez le restaurant sur la carte, ou demandez sa position au gérant.";
const HIDDEN_WITHOUT_POSITION = "Le restaurant n'a pas encore de position : placez-le sur la carte avant de le rendre visible.";
const hasPoint = (p: { latitude?: number | null; longitude?: number | null }) => p.latitude != null && p.longitude != null;

export const menuItemInput = z.object({
  category: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().trim().max(300).nullish(),
  price: amount,
  imageUrl: url.default(null),
  // Photos en plus, montrées dans la fiche du plat.
  imageUrls: z.array(webUrl).max(4, "4 photos en plus au maximum").default([]),
  // Choix sans prix (ex. Sauce : Arachide ou Tomate). Les choix qui changent le prix sont des variantes.
  // optional : le client peut ne rien choisir. multiple : plusieurs réponses permises, au plus max (vide : sans limite).
  options: z
    .array(
      z
        .object({
          name: z.string().trim().min(1, "Nommez le choix (ex. Sauce)").max(40),
          values: z.array(z.string().trim().min(1).max(40).refine((v) => !v.includes(","), "Une réponse ne contient pas de virgule")).min(1).max(12),
          optional: z.boolean().optional(),
          multiple: z.boolean().optional(),
          max: z.number().int().min(1).max(12).nullish(),
          // Réponses épuisées pour le moment : gardées dans la liste, mais le client ne peut pas les choisir.
          off: z.array(z.string().trim().max(40)).max(12).optional(),
        })
        // Une question obligatoire à un seul choix et une seule réponse ne demande rien au client.
        .refine((g) => g.values.length >= 2 || g.optional || g.multiple, "Un choix obligatoire propose au moins 2 réponses")
        .transform((g) => ({
          name: g.name,
          values: g.values,
          ...(g.optional ? { optional: true } : {}),
          ...(g.multiple ? { multiple: true } : {}),
          ...(g.multiple && g.max && g.max < g.values.length ? { max: g.max } : {}),
          ...(g.off?.some((v) => g.values.includes(v)) ? { off: g.values.filter((v) => g.off!.includes(v)) } : {}),
        })),
    )
    .max(5, "5 choix au maximum")
    .default([]),
  // Rubriques de suppléments où le client doit en choisir un pour ce plat (ex. « Accompagnement »).
  requiredGroups: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  // Nombre de choix par rubrique de suppléments (ex. Accompagnements : au moins 2, au plus 6). max vide : sans limite.
  choiceLimits: z
    .array(
      z
        .object({ group: z.string().trim().min(1).max(40), min: z.number().int().min(0).max(30).default(0), max: z.number().int().min(1).max(30).nullable().default(null) })
        .refine((l) => l.max === null || l.max >= l.min, "Le maximum doit être au moins égal au minimum"),
    )
    .max(10)
    .default([]),
  // Plat à composer : pièce choisie en nombre (ex. « boule »), avec un minimum par plat. Vide : plat ordinaire.
  unitName: z.string().trim().min(1).max(30).nullable().default(null),
  minUnits: z.number().int().min(1).max(50).default(1),
  // Vide : illimité. À 0, le plat apparaît épuisé.
  stock: z.number().int().min(0).max(100_000).nullable().default(null),
  available: z.boolean().default(true),
  // Sur place uniquement (vin, etc.) : seul un client assis à table (QR code) peut le commander.
  onSiteOnly: z.boolean().default(false),
  // Menu du jour (src/menuHours.ts) : jours « 1,3,5 » (vide : tous), heures « 11:30 » (vides : toute la journée).
  serveDays: z.string().regex(SERVE_DAYS, "Jours invalides").default(""),
  serveFrom: z.string().regex(HHMM, "Heure invalide").nullable().default(null),
  serveUntil: z.string().regex(HHMM, "Heure invalide").nullable().default(null),
  dishOfDay: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
});

export const variantsInput = z.object({
  variants: z.array(z.object({ name: z.string().trim().min(1).max(60), price: amount })).max(20),
});
export const itemAddonsInput = z.object({ addonIds: z.array(z.string()).max(30) });
// group : rubrique où le supplément apparaît dans la fiche du plat (ex. « Boissons », « Fromage »). Vide : « Suppléments ».
export const addonInput = z.object({
  name: z.string().trim().min(1).max(60),
  price: amount,
  group: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((g) => g || null),
  // Proposé sur tous les plats du restaurant (ex. boissons), sans le cocher plat par plat.
  allItems: z.boolean().default(false),
  available: z.boolean().default(true),
  // Petite photo montrée à côté du supplément dans la fiche du plat (boisson, accompagnement, épice). Vide : sans photo.
  imageUrl: url.default(null),
});


// Une zone sert seulement à placer les livreurs et à répartir les courses. Le prix de la livraison ne dépend plus
// de la zone (09/12/2026) : son prix fixe (deliveryFee) est ignoré.
const zoneInput = z.object({
  name: z.string().trim().min(2),
  deliveryFee: amount.default(0),
  // Centre de la zone, placé sur la carte : la zone d'un colis est celle du centre le plus proche.
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  active: z.boolean().default(true),
});

const driverInput = z.object({
  name: z.string().trim().min(2),
  phone,
  active: z.boolean().default(true),
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).default("APPROVED"),
  online: z.boolean().default(false),
  vehicle: z.enum(["MOTO", "VELO", "VOITURE"]).default("MOTO"),
  zoneId: optionalId.default(null),
  // Salarié de Zedeka : salaire mensuel, pas de part par course, courses attribuées d'office.
  employment: z.enum(["FREELANCE", "STAFF"]).default("FREELANCE"),
  monthlySalary: amount.nullable().default(null),
  // Code PIN de départ (ajout au back-office) ou nouveau PIN (livreur qui l'a oublié). Jamais renvoyé.
  pin: newPinInput.optional(),
  // Pour se connecter aussi avec l'e-mail et le PIN.
  email: optionalEmail.default(null),
  // Rayon de livraison en km (src/deliveryRadius.ts) : l'équipe le règle pour les salariés seulement.
  deliveryRadiusKm: radiusInput.default(null),
});

// Le PIN est haché ; un nouveau PIN débloque aussi le compte après trop d'essais.
const pinData = async (pin: string | undefined) => (pin ? { pinHash: await hashPin(pin), ...PIN_CLEAR } : {});

const parcelCategoryInput = z.object({
  name: z.string().trim().min(2),
  surcharge: amount.default(0),
  perKgFee: amount.default(0),
  active: z.boolean().default(true),
});

const percent = z.number().int().min(0).max(100);
const settingsInput = z.object({
  parcelDriverCommission: percent,
  foodDriverCommission: percent,
  freeCancellationMinutes: z.number().int().min(0).max(240),
  cancellationFeePercent: percent,
  vendorSubscriptionFee: z.number().int().min(0).max(1_000_000),
  proSubscriptionFee: z.number().int().min(0).max(1_000_000),
  essentialOrderLimit: z.number().int().min(0).max(100_000),
  merchantFlatFee: z.number().int().min(0).max(1_000_000),
  merchantFlatFrom: z.number().int().min(0).max(10_000),
  parcelMinFee: z.number().int().min(0).max(1_000_000),
  parcelPerKmFee: z.number().int().min(0).max(100_000),
  parcelMaxFee: z.number().int().min(0).max(1_000_000),
  foodMinFee: z.number().int().min(0).max(1_000_000),
  foodPerKmFee: z.number().int().min(0).max(100_000),
  foodMaxFee: z.number().int().min(0).max(1_000_000),
  foodMaxKm: z.number().int().min(0).max(200),
  foodPricingMode: z.enum(["GRID", "KM"]),
  parcelPricingMode: z.enum(["GRID", "KM"]),
  zedPricingMode: z.enum(["GRID", "KM"]),
  gridTier1Km: z.number().int().min(1).max(100),
  gridTier1Fee: z.number().int().min(0).max(1_000_000),
  gridTier2Km: z.number().int().min(1).max(100),
  gridTier2Fee: z.number().int().min(0).max(1_000_000),
  gridTier3Fee: z.number().int().min(0).max(1_000_000),
  nightSurcharge: z.number().int().min(0).max(100_000),
  weekendSurcharge: z.number().int().min(0).max(100_000),
  dayStartHour: z.number().int().min(0).max(23),
  nightStartHour: z.number().int().min(1).max(24),
  mobileMoneyEnabled: z.boolean(),
  depositAmount: z.number().int().min(0).max(1_000_000),
  depositLowThreshold: z.number().int().min(0).max(1_000_000),
  zedEnabled: z.boolean(),
  zedRadiusM: z.number().int().min(200).max(10_000),
  zedOfferSeconds: z.number().int().min(10).max(120),
  zedMaxOffers: z.number().int().min(1).max(20),
  zedFarRadiusM: z.number().int().min(500).max(30_000),
  zedMinFee: z.number().int().min(0).max(100_000),
  zedPerKmFee: z.number().int().min(0).max(10_000),
  zedMonthPrice: z.number().int().min(0).max(1_000_000),
  zedDayPrice: z.number().int().min(0).max(100_000),
  zedTrialDays: z.number().int().min(0).max(365),
  zedPaymentNumber: z.string().trim().max(30),
  zedekaWhatsapp: z.string().trim().max(30),
  zedButtonColor: z.enum(["SUN", "GREEN", "CORAL", "INK"]),
  // Inscription des livreurs indépendants : engins acceptés et pièces par engin (src/driverSignup.ts).
  driverSignupRules: signupRulesInput.transform((r) => JSON.stringify(r)),
  leaseHomeRate: z.number().int().min(0).max(100_000),
  leaseZedekaRate: z.number().int().min(0).max(100_000),
  leaseBlockDays: z.number().int().min(0).max(60),
  plusEnabled: z.boolean(),
  plusMonthlyFee: z.number().int().min(0).max(1_000_000),
  plusDeliveryDiscount: percent,
  plusMinSubtotal: z.number().int().min(0).max(1_000_000),
  loyaltySpendPerPoint: z.number().int().min(0).max(100_000),
  loyaltyRewardPoints: z.number().int().min(0).max(1_000_000),
  sponsorWeekFee: z.number().int().min(0).max(10_000_000),
  schoolMonthlyFee: z.number().int().min(0).max(1_000_000),
  schoolOneWayFee: z.number().int().min(0).max(1_000_000),
  studentMonthlyFee: z.number().int().min(0).max(1_000_000),
  studentOneWayFee: z.number().int().min(0).max(1_000_000),
  schoolGraceDays: z.number().int().min(0).max(28),
  schoolMaxPerDriver: z.number().int().min(0).max(50),
  // Primes des livreurs (src/driverBonus.ts), en FCFA. 0 : prime coupée.
  rainBonus: z.number().int().min(0).max(100_000),
  streakBonus: z.number().int().min(0).max(100_000),
  streakLength: z.number().int().min(2).max(100),
  // Primes du contrat des livreurs salariés (src/driverBonus.ts). Rang 0 : prime coupée.
  staffTenthRank: z.number().int().min(0).max(100),
  staffTenthMin: z.number().int().min(0).max(100_000),
  staffDayTier1Rank: z.number().int().min(0).max(100),
  staffDayTier1Bonus: z.number().int().min(0).max(100_000),
  staffDayTier2Rank: z.number().int().min(0).max(100),
  staffDayTier2Bonus: z.number().int().min(0).max(100_000),
  staffMonthRank: z.number().int().min(0).max(5_000),
  staffMonthBonus: z.number().int().min(0).max(1_000_000),
  staffRainStreak: z.boolean(),
  // Heure limite de remise des espèces par les livreurs (src/cashRemit.ts). 0 : pas d'heure.
  cashRemitHour: z.number().int().min(0).max(23),
  salesExclusiveMonthTarget: z.number().int().min(0).max(10_000),
  salesBtobWeekTarget: z.number().int().min(0).max(10_000),
  bagStartFee: z.number().int().min(0).max(100_000),
  bagMonthlyFee: z.number().int().min(0).max(100_000),
  driverSubDayPrice: z.number().int().min(0).max(100_000),
  driverSubMonthPrice: z.number().int().min(0).max(1_000_000),
  bagValue: z.number().int().min(0).max(1_000_000),
  // Commandes bloquées (src/alerts.ts), en minutes. 0 : alerte coupée.
  stuckPrepGraceMinutes: z.number().int().min(0).max(240),
  stuckReadyMinutes: z.number().int().min(0).max(240),
  stuckHandoverMinutes: z.number().int().min(0).max(600),
  pendingAutoCancelMinutes: z.number().int().min(0).max(240),
  // Paie : net au-delà duquel le directeur approuve le bulletin (0 : toujours), audit du 15 décembre 2026.
  payrollApprovalThreshold: z.number().int().min(0).max(100_000_000),
});

export function adminCatalogRouter(prisma: PrismaClient, config: { frontendOrigin: string; files?: FileStore } = { frontendOrigin: "" }) {
  const router = Router();
  const locationRequest = { select: { status: true, expiresAt: true, respondedAt: true } } as const;
  const withState = <R extends Parameters<typeof restaurantLocationState>[0]>(r: R, now = new Date()) => {
    const { locationRequest: q, ...rest } = r;
    return { ...rest, locationState: restaurantLocationState(r, now), locationRequestExpiresAt: q?.expiresAt ?? null };
  };
  async function newLink(r: { id: string; name: string; phone: string }) {
    const { token, expiresAt } = await issueRestaurantLink(prisma, r.id, new Date());
    return restaurantLocationLink(config.frontendOrigin, token, r, expiresAt);
  }

  // --- Restaurants ---

  // Commandes livrées depuis le début du mois, par restaurant (ou pour un seul).
  const deliveredThisMonth = async (restaurantId?: string) => {
    const rows = await prisma.order.groupBy({
      by: ["restaurantId"],
      _count: { _all: true },
      where: { type: "FOOD", status: "DELIVERED", deliveredAt: { gte: monthStart() }, ...(restaurantId ? { restaurantId } : { restaurantId: { not: null } }) },
    });
    return new Map(rows.map((r) => [r.restaurantId as string, r._count._all]));
  };

  router.get("/restaurants", async (_req, res) => {
    const [ratings, restaurants] = await Promise.all([
      prisma.order.groupBy({ by: ["restaurantId"], _avg: { restaurantRating: true }, _count: { restaurantRating: true }, where: { restaurantRating: { not: null } } }).then((g) =>
        g.map((r) => ({ restaurantId: r.restaurantId, avg: r._avg.restaurantRating, count: r._count.restaurantRating })),
      ),
      // Accès et écran du commerce lus dans la même lecture (src/restaurantReach.ts) : le mot de passe et le PIN hachés
      // ne servent qu'à savoir s'ils existent et ne partent pas dans la réponse.
      prisma.restaurant.findMany({
        where: { deletedAt: null },
        orderBy: { name: "asc" },
        omit: { ...RESTAURANT_SECRETS, ownerPasswordHash: false, pinHash: false },
        include: { zone: { select: { name: true } }, _count: { select: { orders: true, menuItems: true } }, locationRequest, staff: REACH_SELECT.staff },
      }).then((list) => list.map((r) => withState(r))),
    ]);
    // Commandes livrées ce mois : le palier Pro est conseillé au-delà du seuil des réglages.
    const [month, settings, push] = await Promise.all([deliveredThisMonth(), getSettings(prisma), pushByRestaurant(prisma)]);
    const now = new Date();
    // Note moyenne donnée par les clients à la clôture de la livraison.
    res.json(
      restaurants.map(({ ownerPasswordHash, pinHash, staff, ...r }) => {
        const delivered = month.get(r.id) ?? 0;
        const reach = reachOf({ ...r, ownerPasswordHash, pinHash, staff }, push.get(r.id) ?? null, now);
        return { ...r, ...ratingOf(ratings.find((g) => g.restaurantId === r.id)), ...reach, deliveredThisMonth: delivered, proAdvised: proAdvised(r.plan, delivered, settings.essentialOrderLimit) };
      }),
    );
  });

  router.get("/restaurants/:id", async (req, res) => {
    const restaurant = await prisma.restaurant.findUnique({
      where: { id: req.params.id },
      omit: { ...RESTAURANT_SECRETS, pinHash: false },
      include: {
        menuItems: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] },
        addons: { orderBy: { name: "asc" } },
        banners: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
        locationRequest,
      },
    });
    if (!restaurant || restaurant.deletedAt) {
      res.status(404).json({ error: "Restaurant introuvable" });
      return;
    }
    // Variantes et suppléments lus par restaurant : une carte de plus de 100 plats dépasserait la limite de D1.
    const relations = await menuRelations(prisma, restaurant.id);
    restaurant.menuItems = restaurant.menuItems.map((m) => ({ ...m, variants: relations.variants(m.id), addons: relations.addons(m.id).map(({ id }) => ({ id })) }));
    const { pinHash, ...rest } = restaurant;
    const [month, settings] = await Promise.all([deliveredThisMonth(restaurant.id), getSettings(prisma)]);
    const delivered = month.get(restaurant.id) ?? 0;
    res.json({
      ...withState(rest),
      hasPin: !!pinHash,
      categories: STORE_CATEGORIES,
      // Palier : commandes livrées ce mois, seuil Essentiel et prix des deux paliers.
      deliveredThisMonth: delivered,
      proAdvised: proAdvised(restaurant.plan, delivered, settings.essentialOrderLimit),
      planPrices: { FREE: planFee("FREE", settings), ESSENTIEL: planFee("ESSENTIEL", settings), PRO: planFee("PRO", settings), limit: settings.essentialOrderLimit },
    });
  });

  // Identifiants de l'espace restaurant (le mot de passe n'est jamais renvoyé).
  router.put(
    "/restaurants/:id/access",
    write(
      z.object({ email: z.string().trim().toLowerCase().email("e-mail invalide"), password: z.string().min(8, "au moins 8 caractères") }),
      async (data, id) => {
        const r = await prisma.restaurant.update({
          where: { id },
          // Nouveau mot de passe : les sessions ouvertes avec l'ancien sont fermées.
          data: { ownerEmail: data.email, ownerPasswordHash: await bcrypt.hash(data.password, 10), sessionsValidFrom: new Date() },
        });
        return { ownerEmail: r.ownerEmail };
      },
    ),
  );

  // Code PIN du gérant (connexion par numéro et PIN), donné par l'équipe. Jamais renvoyé ; un nouveau PIN débloque
  // aussi le compte après trop d'essais. null retire le PIN.
  router.put(
    "/restaurants/:id/pin",
    write(z.object({ pin: newPinInput.nullable() }), async (data, id) => {
      await prisma.restaurant.update({
        where: { id },
        data: { pinHash: data.pin ? await hashPin(data.pin) : null, ...PIN_CLEAR },
      });
      return { hasPin: !!data.pin };
    }),
  );

  router.post(
    "/restaurants",
    // Sans prix indiqué, le restaurant paie l'abonnement en vigueur.
    write(newRestaurantInput, async ({ requestLocation, ...data }) => {
      const placed = hasPoint(data);
      if (!placed && !requestLocation) throw new HttpError(400, NO_POSITION);
      const restaurant = await prisma.restaurant.create({
        data: {
          ...data,
          ...(placed ? {} : { latitude: null, longitude: null, active: false }),
          subscriptionFee: data.subscriptionFee === undefined ? planFee(data.plan, await getSettings(prisma)) : data.subscriptionFee,
        },
        omit: RESTAURANT_SECRETS,
      });
      if (placed) return restaurant;
      return { ...restaurant, locationLink: await newLink(restaurant) };
    }),
  );
  router.patch(
    "/restaurants/:id",
    write(
      restaurantInput,
      async (data, id, res) => {
        const found = await prisma.restaurant.findUnique({
          where: { id },
          select: { active: true, latitude: true, longitude: true, deletedAt: true, plan: true, subscriptionFee: true, payoutPhone: true, commissionRate: true },
        });
        if (!found || found.deletedAt) throw new HttpError(404, "Restaurant introuvable");
        // Numéro de reversement, commission, abonnement et palier : directeur seul (audit du 15 décembre 2026).
        if (!isDirector(res)) {
          const locked = lockedFieldsChanged(data, found, DIRECTOR_RESTAURANT_MONEY_FIELDS);
          if (locked.length) throw new HttpError(403, "Numéro de reversement, commission et abonnement : seul le directeur les change");
        }
        const { deletedAt: _deleted, plan: currentPlan, subscriptionFee: currentFee, payoutPhone: _phone, commissionRate: _rate, ...current } = found;
        // Nouveau palier : son prix des réglages, sauf si l'équipe a saisi un autre prix dans la même demande.
        if (data.plan && data.plan !== currentPlan && (data.subscriptionFee === undefined || data.subscriptionFee === currentFee)) {
          data.subscriptionFee = planFee(data.plan, await getSettings(prisma));
        }
        const next = { ...current, ...data };
        // Une position ne s'efface pas : on la déplace. Et un restaurant sans position ne devient pas visible.
        if (hasPoint(current) && !hasPoint(next)) throw new HttpError(400, "La position du restaurant est obligatoire : déplacez-la plutôt que de l'effacer.");
        if (!hasPoint(next) && next.active && !current.active) throw new HttpError(400, HIDDEN_WITHOUT_POSITION);
        const restaurant = await prisma.restaurant.update({ where: { id }, data, omit: RESTAURANT_SECRETS });
        // Position placée par l'admin : le lien envoyé au gérant ne sert plus.
        if (data.latitude != null && data.longitude != null) {
          await prisma.locationRequest.updateMany({ where: { restaurantId: id, status: { in: ["PENDING", "OPENED"] } }, data: { status: "REVOKED" } });
        }
        return restaurant;
      },
      { partial: true },
    ),
  );

  // Supprimer un restaurant (directeur et administrateur adjoint, comme les livreurs ; ni la managerin ni le
  // dispatcheur n'ont cette route). Refusé tant qu'une commande est en cours ou qu'il reste de
  // l'argent du dépôt Zedeka chez lui. Sans aucun historique (commandes, relevés, dépôts), il est effacé avec sa
  // carte, son équipe et ses tables. Sinon il est fermé et masqué : accès du gérant et de l'équipe effacés, tables
  // et lien de la carte libérés, plats retirés ; la ligne reste pour que les commandes passées, les finances et
  // les rapports gardent son nom.
  router.delete("/restaurants/:id", async (req, res) => {
    const id = String(req.params.id);
    const restaurant = await prisma.restaurant.findUnique({ where: { id }, select: { id: true, deletedAt: true } });
    if (!restaurant || restaurant.deletedAt) {
      res.status(404).json({ error: "Restaurant introuvable" });
      return;
    }
    const [ongoing, orders, settlements, deposit] = await Promise.all([
      prisma.order.count({ where: { restaurantId: id, status: { in: OPEN } } }),
      prisma.order.count({ where: { restaurantId: id } }),
      prisma.restaurantSettlement.count({ where: { restaurantId: id } }),
      depositBalance(prisma, id),
    ]);
    if (ongoing > 0) {
      res.status(409).json({ error: "Ce restaurant a une commande en cours. Terminez-la ou annulez-la avant de le supprimer." });
      return;
    }
    if (deposit.balance > 0) {
      res.status(409).json({
        error: `Ce restaurant a encore ${formatFcfa(deposit.balance)} du dépôt Zedeka. Enregistrez leur retour dans Finances avant de le supprimer.`,
      });
      return;
    }
    // Dans les deux cas : navigateurs et téléphones du gérant et de l'équipe désabonnés des notifications, dossier
    // de candidature vidé (fichiers envoyés, coordonnées du gérant, mobile money, RCCM, NIF, mot de passe).
    await prisma.pushSubscription.deleteMany({ where: { role: "restaurant", subject: id } });
    await eraseVendorApplication(prisma, config.files, id);
    if (orders === 0 && settlements === 0 && !deposit.active) {
      // Les variantes, l'équipe, les tables et la demande de position partent avec (ON DELETE CASCADE).
      await prisma.menuItem.deleteMany({ where: { restaurantId: id } });
      await prisma.addon.deleteMany({ where: { restaurantId: id } });
      await prisma.restaurant.delete({ where: { id } });
      res.json({ deleted: true, kept: false });
      return;
    }
    const now = new Date();
    await prisma.restaurantStaff.deleteMany({ where: { restaurantId: id } });
    await prisma.restaurantTable.deleteMany({ where: { restaurantId: id } });
    await prisma.locationRequest.updateMany({ where: { restaurantId: id, status: { in: ["PENDING", "OPENED"] } }, data: { status: "REVOKED" } });
    await prisma.menuItem.updateMany({ where: { restaurantId: id }, data: { available: false } });
    await prisma.restaurant.update({
      where: { id },
      data: {
        deletedAt: now,
        active: false,
        // Lien de la carte et e-mail du gérant libérés (ils sont uniques) : ils pourront resservir.
        slug: `supprime-${id}`,
        ownerEmail: null,
        ownerPasswordHash: null,
        pinHash: null,
        sessionsValidFrom: now,
      },
    });
    res.json({ deleted: true, kept: true });
  });

  // Lien pour que le gérant indique lui-même la position du restaurant (remplace le précédent).
  router.post("/restaurants/:id/location-link", async (req, res) => {
    const r = await prisma.restaurant.findUnique({ where: { id: req.params.id }, select: { id: true, name: true, phone: true } });
    if (!r) {
      res.status(404).json({ error: "Restaurant introuvable" });
      return;
    }
    res.status(201).json(await newLink(r));
  });

  // Tables et QR codes (commande sur place) : l'admin les crée et les gère comme le gérant.
  router.use(
    "/restaurants/:id/tables",
    tablesRouter(prisma, async (req) => {
      const r = await prisma.restaurant.findUnique({ where: { id: String(req.params.id) }, select: { id: true, deletedAt: true } });
      return r && !r.deletedAt ? r.id : null;
    }),
  );

  // --- Plats, variantes, suppléments ---

  // Photo d'un plat envoyée depuis l'appareil ; le lien renvoyé va ensuite dans imageUrl.
  router.post("/restaurants/:id/images", rawImage, async (req, res) => {
    const r = await prisma.restaurant.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!r || !config.files) {
      res.status(404).json({ error: "Restaurant introuvable" });
      return;
    }
    await storeMenuImage(req, res, config.files, r.id, config.frontendOrigin);
  });

  router.post(
    "/restaurants/:id/items",
    write(menuItemInput, async (data, id, res) => {
      const item = await prisma.menuItem.create({ data: { ...data, restaurantId: id } });
      await noteStockEdit(prisma, item, null, item.stock, staffName(res) ?? "Équipe Zedeka");
      return item;
    }),
  );
  router.patch(
    "/items/:id",
    write(menuItemInput, (data, id, res) => updateMenuItem(prisma, id, data, staffName(res) ?? "Équipe Zedeka"), { partial: true }),
  );
  // Ordre de la carte : plats et rubriques remontés ou descendus (ce qui se commande le plus en haut).
  router.put("/restaurants/:id/menu-order", write(menuOrderInput, ({ ids }, id) => saveMenuOrder(prisma, id, ids)));

  // Remplace toute la liste des variantes d'un plat.
  router.put(
    "/items/:id/variants",
    write(
      variantsInput,
      async (data, id) => {
        await prisma.menuVariant.deleteMany({ where: { menuItemId: id } });
        await prisma.menuVariant.createMany({
          data: data.variants.map((v, i) => ({ ...v, sortOrder: i, menuItemId: id })),
        });
        return prisma.menuVariant.findMany({ where: { menuItemId: id }, orderBy: { sortOrder: "asc" } });
      },
      { partial: true },
    ),
  );

  router.put(
    "/items/:id/addons",
    write(
      itemAddonsInput,
      async (data, id) => {
        const item = await prisma.menuItem.findUnique({ where: { id } });
        if (!item) throw new HttpError(404, "Plat introuvable");
        const addons = await prisma.addon.findMany({ where: { id: { in: data.addonIds }, restaurantId: item.restaurantId } });
        return prisma.menuItem.update({
          where: { id },
          data: { addons: { set: addons.map((a) => ({ id: a.id })) } },
          include: { addons: { select: { id: true } } },
        });
      },
      { partial: true },
    ),
  );

  // --- Bannières d'un commerce ---

  router.post(
    "/restaurants/:id/banners",
    write(bannerInput, async (data, id) => {
      const count = await prisma.restaurantBanner.count({ where: { restaurantId: id } });
      if (count >= MAX_BANNERS) throw new HttpError(400, `${MAX_BANNERS} bannières au maximum`);
      if (data.menuItemId && !(await prisma.menuItem.findFirst({ where: { id: data.menuItemId, restaurantId: id }, select: { id: true } }))) {
        throw new HttpError(400, "Cet article n'est pas sur la carte de ce commerce");
      }
      return prisma.restaurantBanner.create({ data: { ...data, restaurantId: id, position: count } });
    }),
  );
  router.patch(
    "/banners/:id",
    write(
      bannerInput.extend({ position: z.number().int().min(0).max(100) }),
      async (data, id) => {
        const banner = await prisma.restaurantBanner.findUnique({ where: { id }, select: { restaurantId: true } });
        if (!banner) throw new HttpError(404, "Bannière introuvable");
        if (data.menuItemId && !(await prisma.menuItem.findFirst({ where: { id: data.menuItemId, restaurantId: banner.restaurantId }, select: { id: true } }))) {
          throw new HttpError(400, "Cet article n'est pas sur la carte de ce commerce");
        }
        return prisma.restaurantBanner.update({ where: { id }, data });
      },
      { partial: true },
    ),
  );
  router.delete("/banners/:id", async (req, res) => {
    const { count } = await prisma.restaurantBanner.deleteMany({ where: { id: req.params.id } });
    res.status(count ? 204 : 404).end();
  });

  router.post(
    "/restaurants/:id/addons",
    write(addonInput, (data, id) => prisma.addon.create({ data: { ...data, restaurantId: id } })),
  );
  router.patch("/addons/:id", write(addonInput, (data, id) => prisma.addon.update({ where: { id }, data }), { partial: true }));

  // --- Zones ---

  router.get("/zones", async (_req, res) => {
    res.json(await prisma.zone.findMany({ where: { id: { not: PARCEL_ZONE_ID } }, orderBy: { name: "asc" } }));
  });
  router.post(
    "/zones",
    write(zoneInput, (data) => prisma.zone.create({ data })),
  );
  router.patch(
    "/zones/:id",
    write(
      zoneInput,
      async (data, id) => {
        const current = await prisma.zone.findUnique({ where: { id } });
        if (!current) throw new HttpError(404, "Zone introuvable");
        return prisma.zone.update({ where: { id }, data });
      },
      { partial: true },
    ),
  );

  // --- Livreurs ---

  router.get("/drivers", async (_req, res) => {
    const today = new Date(new Date().toISOString().slice(0, 10));
    const [drivers, ratings, counts] = await Promise.all([
      prisma.driver.findMany({
        where: { deletedAt: null },
        orderBy: [{ status: "asc" }, { name: "asc" }],
        // Pièces (sans les fichiers) et moto du parc prise en ce moment.
        include: { zone: { select: { name: true } }, zedDocuments: { select: { kind: true, createdAt: true, issuedAt: true, expiresAt: true } }, motorbike: { select: { id: true, plate: true, label: true } } },
      }),
      prisma.order
        .groupBy({ by: ["driverId"], _avg: { driverRating: true }, _count: { driverRating: true }, where: { driverRating: { not: null } } })
        .then((g) => g.map((r) => ({ driverId: r.driverId, avg: r._avg.driverRating, count: r._count.driverRating }))),
      prisma.order.groupBy({
        by: ["driverId"],
        _count: { _all: true },
        where: { createdAt: { gte: today }, status: { not: "CANCELLED" }, driverId: { not: null } },
      }),
    ]);
    const director = isDirector(res);
    res.json(
      drivers.map(({ monthlySalary, ...d }) => ({ ...withoutPin(d), ...(director ? { monthlySalary } : {}), ordersToday: counts.find((c) => c.driverId === d.id)?._count._all ?? 0, ...ratingOf(ratings.find((r) => r.driverId === d.id)) })),
    );
  });
  router.post(
    "/drivers",
    write(driverInput, async ({ pin, ...data }, _id, res) => {
      if (!isDirector(res) && data.monthlySalary !== null) throw new HttpError(403, "Le salaire est réservé au directeur");
      if (data.employment !== "STAFF" && data.deliveryRadiusKm !== null) throw new HttpError(403, "Le rayon de livraison d'un livreur indépendant se règle dans son application");
      return withoutPin(await prisma.driver.create({ data: { ...data, ...(await pinData(pin)) } }));
    }),
  );
  router.patch(
    "/drivers/:id",
    write(
      driverInput,
      async ({ pin, ...data }, id, res) => {
        if (isDeputy(res) && DEPUTY_LOCKED_DRIVER_FIELDS.some((f) => data[f] !== undefined)) {
          throw new HttpError(403, "Le salaire est réservé au directeur");
        }
        if (!isDirector(res) && !isDeputy(res) && DIRECTOR_DRIVER_FIELDS.some((f) => data[f] !== undefined)) {
          throw new HttpError(403, "Le nom, le numéro, l'e-mail, le statut salarié et le salaire sont réservés au directeur");
        }
        // Choisir le PIN d'un livreur permet de se connecter à sa place : réservé au directeur et à l'adjoint.
        if (pin !== undefined && !isDirector(res) && !isDeputy(res)) {
          throw new HttpError(403, "Le code PIN d'un livreur est réservé au directeur");
        }
        // Rayon de livraison : celui d'un indépendant est son choix, dans son application.
        if (data.deliveryRadiusKm !== undefined) {
          const employment = data.employment ?? (await prisma.driver.findUnique({ where: { id }, select: { employment: true } }))?.employment;
          if (employment !== "STAFF") throw new HttpError(403, "Le rayon de livraison d'un livreur indépendant se règle dans son application");
        }
        // Valider une candidature active le livreur ; la refuser le désactive.
        const extra = data.status === "APPROVED" ? { active: data.active ?? true } : data.status === "REJECTED" ? { active: false, online: false } : {};
        // Suspendu, refusé, numéro ou PIN changé : les sessions ouvertes sur ses téléphones sont fermées.
        // Une réactivation ne les rouvre pas, le livreur se reconnecte avec un code.
        const revoke = data.active === false || data.status === "REJECTED" || data.phone !== undefined || pin ? { sessionsValidFrom: new Date() } : {};
        // Plus salarié, suspendu ou refusé : la moto du parc qu'il avait est reprise.
        if (data.employment === "FREELANCE" || data.active === false || data.status === "REJECTED") await releaseMotorbike(prisma, id);
        return withoutPin(await prisma.driver.update({ where: { id }, data: { ...data, ...extra, ...revoke, ...(await pinData(pin)) } }));
      },
      { partial: true },
    ),
  );

  // Supprimer un livreur (directeur et adjoint : la route n'est pas ouverte au dispatcheur). Règles dans
  // deleteDriverAccount (accountDeletion.ts), les mêmes que la suppression depuis l'application livreur.
  router.delete("/drivers/:id", async (req, res) => {
    const result = await deleteDriverAccount(prisma, config.files, String(req.params.id), "admin");
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ deleted: true, kept: result.kept });
  });

  // --- Colis ---

  router.get("/parcel-categories", async (_req, res) => {
    res.json(await prisma.parcelCategory.findMany({ orderBy: { name: "asc" } }));
  });
  router.post("/parcel-categories", write(parcelCategoryInput, (data) => prisma.parcelCategory.create({ data })));
  router.patch(
    "/parcel-categories/:id",
    write(parcelCategoryInput, (data, id) => prisma.parcelCategory.update({ where: { id }, data }), { partial: true }),
  );

  // --- Réglages ---

  // L'empreinte de la clé de synchronisation des photos ne sort pas (src/photoLibrary.ts).
  const shownSettings = <T extends { photoSyncKeyHash?: string | null; driverSignupRules: string | null }>({ photoSyncKeyHash: _hash, ...rest }: T) => ({
    ...rest,
    driverSignupRules: parseSignupRules(rest.driverSignupRules),
  });
  router.get("/settings", async (_req, res) => {
    res.json(shownSettings(await getSettings(prisma)));
  });
  router.patch(
    "/settings",
    write(
      settingsInput,
      async (data) => {
        await getSettings(prisma);
        const saved = await prisma.settings.update({ where: { id: 1 }, data });
        invalidateServices(); // « Mode Zed » et couleur du bouton : la feuille Services les reprend tout de suite
        return shownSettings(saved);
      },
      { partial: true },
    ),
  );

  return router;
}

// Note moyenne (au dixième) et nombre de notes, pour les listes de l'admin.
function ratingOf(g: { avg: number | null; count: number } | undefined) {
  return { rating: g?.avg ? Math.round(g.avg * 10) / 10 : null, ratingCount: g?.count ?? 0 };
}
