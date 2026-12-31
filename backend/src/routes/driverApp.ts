import { type Response, Router } from "express";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { fetchRoute, kmBetween, MAX_ROUTE_KM, parsePoint, type RouteFetcher } from "../routing.js";
import { bearer, CUSTOMER_TOKEN_TTL_MS, type HeadersOnly, issueToken, readToken, revokedLongToken } from "../auth.js";
import { normalizePhone, phoneTail } from "../customer.js";
import { ASSIGNMENT_TIMEOUT_MS, canDriverMove, cashDue, checkCash, earningsSummary, eventTime, ISSUE_KINDS, OFFLINE_AFTER_MS, shouldRestoreOnline, silenceLimitMs } from "../driver.js";
import type { Notifier } from "../notify.js";
import { OPEN, statusUpdate } from "../orderFlow.js";
import { cashToRemit, COST_SELECT, depositCost, driverAdvance, paidByDriverOnSite, TO_REMIT } from "../deposit.js";
import { formatFcfa } from "../pricing.js";
import { CODE_LOCKED_MESSAGE, closeDelivery, tryDeliveryCode } from "../receipt.js";
import { stampOnce } from "../orderTrack.js";
import { offerSelect, offerView } from "../driverOffer.js";
import { HttpError } from "./adminWrite.js";
import { requestEmailOtp, requestOtp, verifyOtp, type PhoneVerifier } from "../otp.js";
import { checkPin, checkPinAttempt, hashPin, newPinInput, PIN_CLEAR, PIN_RESET_WINDOW_MS, pinAlertSms, type PinTable, waitText } from "../pin.js";
import { pushRoutes } from "./partnerAccount.js";
import type { EmailSender } from "../email.js";
import { langOf } from "../i18n.js";
import { emailInput, firstError, getSettings, zedekaWhatsapp, isMissing } from "../util.js";
import { notifyCustomer } from "../customerNotify.js";
import type { FileStore } from "../storage.js";
import { zedCurrent, zedDriverRoutes, zedSignupRoutes } from "./zedApp.js";
import { driverSignupRoutes } from "./driverSignupApp.js";
import { parseDocuments } from "../driverSignup.js";
import { missionsSummary, serviceProviderRoutes } from "./serviceApp.js";
import { deleteDriverAccount } from "../accountDeletion.js";
import { confirmSlot, DEFAULT_SLOT_OFFER_SECONDS, hhmm, isSlotOffer, offerTimeoutMs, onSlotReserved, PICKUP_LEAD_MS, releaseSlot, SLOT_GAP_MS } from "../scheduledPickup.js";
import { assignMotorbike, needsMotorbike, releaseAtEndOfShift } from "../fleet.js";
import { missingDocuments } from "../driverDocuments.js";
import { driverKitRoutes } from "./driverKit.js";
import { driverLeaseRoutes } from "./driverLease.js";
import { driverChallenges } from "../loyalty.js";
import { driverSchoolRoutes } from "./driverSchool.js";
import { driverFinanceRoutes } from "./driverFinance.js";
import { leaseBlockError, leaseSummary } from "../lease.js";
import { answerFavorite, driverFavorites, FAVORITE_NAME, FavoriteError, favoriteDispatch } from "../favorites.js";
import { driverChatRoutes } from "../chat.js";
import { type CallConfig, driverCallRoutes } from "../voiceCall.js";
import { mountDirectCallRoutes } from "../directCall.js";
import { teamBoardDriverRoutes } from "../teamPresence.js";
import { teamChatDriverRoutes } from "../teamChat.js";
import { memoryStore } from "../storage.js";
import { radiusInput } from "../deliveryRadius.js";
import { breakStreak, deliveredCounts } from "../driverBonus.js";
import { foodDeliveryFee, parcelDeliveryFee } from "../delivery.js";
import { roadKm } from "../roadDistance.js";
import { positionProblem, wrongPointPrice, type WrongPointResult } from "../wrongPoint.js";
import { feeSummary } from "../driverFee.js";
import type { PaymentProvider } from "../payments/provider.js";
import { driverWalletAccess, proWalletRouter } from "./walletPro.js";
import { interestsOf, noteInterest, toolInput } from "../toolInterest.js";
import { versionHandler } from "../appVersion.js";
import { createDriverParcel, driverParcelInput } from "../driverParcel.js";

// Application livreur (/api/livreur) : connexion par numéro et code PIN (code SMS pour le PIN oublié), courses proposées par la répartition,
// étapes de livraison, espèces, gains, position et signalement de problème.

type Config = {
  payments?: PaymentProvider | null;
  secret: string;
  notifier: Notifier;
  devCodes: boolean;
  verifier?: PhoneVerifier;
  dispatchPhone: string;
  frontendOrigin?: string;
  email?: EmailSender;
  files?: FileStore;
  // Service d'itinéraire (compatible OSRM) de l'écran « Naviguer » ; fetcher remplacé dans les tests.
  routingUrl?: string;
  routeFetcher?: RouteFetcher;
  // Délai d'attente d'un itinéraire : plus long avec notre serveur, qui peut être en train de démarrer.
  routeTimeoutMs?: number;
  // Appel dans l'appli avec le client (src/voiceCall.ts).
  calls?: CallConfig;
};

const phoneInput = z.string().transform((v, ctx) => {
  const phone = normalizePhone(v);
  if (!phone) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Numéro togolais invalide (8 chiffres)" });
    return z.NEVER;
  }
  return phone;
});

// Formulaires de connexion : le message seul (« Le code PIN a 4 chiffres »), sans le nom du champ devant.
function plainError(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue && !(isMissing(issue)) ? issue.message : firstError(error);
}

// Les codes livreur sont rangés à part de ceux des clients (même table, clé préfixée).
export const otpKey = (phone: string) => `driver:${phone}`;
const emailKey = (email: string) => `driver:email:${email}`;

// Livreur dont le numéro (enregistré tel quel à la candidature) finit par les mêmes 8 chiffres.
export async function driverByPhone(prisma: PrismaClient, phone: string) {
  const tail = phoneTail(phone);
  // Les numéros sont gardés tels que saisis (« 93 44 55 66 ») : on présélectionne sur les 2 derniers chiffres,
  // toujours collés, puis on compare les 8 derniers chiffres sans espaces.
  const candidates = await prisma.driver.findMany({ where: { phone: { endsWith: tail.slice(-2) } } });
  return candidates.find((d) => d.phone.replace(/\D/g, "").slice(-8) === tail) ?? null;
}

const orderSelect = {
  id: true,
  code: true,
  type: true,
  status: true,
  customerName: true,
  customerPhone: true,
  address: true,
  latitude: true,
  longitude: true,
  locationSource: true,
  locationRequest: { select: { status: true, accuracyM: true } },
  note: true,
  pickupAddress: true,
  pickupLatitude: true,
  pickupAt: true,
  pickupLongitude: true,
  recipientName: true,
  recipientPhone: true,
  weightKg: true,
  parcelSize: true,
  parcelCategory: { select: { name: true } },
  paymentMethod: true,
  paymentStatus: true,
  companyId: true,
  payer: true,
  total: true,
  subtotal: true,
  commission: true,
  fulfillment: true,
  restaurantId: true,
  deliveryFee: true,
  extraFee: true,
  driverEarning: true,
  cashCollected: true,
  cashNote: true,
  prepMinutes: true,
  createdAt: true,
  confirmedAt: true,
  readyAt: true,
  pickedUpAt: true,
  deliveredAt: true,
  handedOverAt: true,
  closedBy: true,
  receiptDisputedAt: true,
  cancelledAt: true,
  cancellationReason: true,
  distanceKm: true,
  discount: true,
  promoCode: true,
  promoPayer: true,
  restaurantMessage: true,
  restaurantMessageAt: true,
  zone: { select: { name: true } },
  restaurant: { select: { name: true, phone: true, address: true, latitude: true, longitude: true, _count: { select: { deposits: true } } } },
  items: { select: { name: true, variantName: true, quantity: true } },
  storeSale: true,
} satisfies Prisma.OrderSelect;

type DriverOrder = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
// restaurantPay : ce que le livreur indépendant paie au restaurant en retirant un repas (restaurant avec un dépôt
// Zedeka) ; Zedeka le retient sur les espèces qu'il remet.
// La commission de Zedeka sur le restaurant ne part jamais au livreur (audit du 15 décembre 2026) : lue pour le
// calcul de restaurantPay, retirée de la réponse.
const withCash = <T extends DriverOrder>({ commission, ...o }: T, employment: "STAFF" | "FREELANCE" | null) => ({
  ...o,
  cashDue: cashDue(o),
  restaurantPay: paidByDriverOnSite(o, (o.restaurant?._count.deposits ?? 0) > 0, employment) ? depositCost({ ...o, commission }) : 0,
});
const employmentOf = async (prisma: PrismaClient, driverId: string) =>
  (await prisma.driver.findUnique({ where: { id: driverId }, select: { employment: true } }))?.employment === "STAFF" ? ("STAFF" as const) : ("FREELANCE" as const);

// Courses proposées restées sans réponse : retirées au livreur et signalées à la répartition.
// Réservation d'un retrait programmé : 3 min (réglage slotOfferSeconds) au lieu de 60 s.
export async function expireAssignments(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const candidates = await prisma.driverAssignment.findMany({
    where: { status: "SENT", createdAt: { lt: new Date(now.getTime() - ASSIGNMENT_TIMEOUT_MS) } },
    select: { id: true, orderId: true, driverId: true, createdAt: true, driver: { select: { name: true } }, order: { select: { code: true, pickupAt: true } } },
  });
  const slotSeconds = candidates.some((a) => isSlotOffer(a.order.pickupAt, a.createdAt)) ? await slotOfferSeconds(prisma) : DEFAULT_SLOT_OFFER_SECONDS;
  const late = candidates.filter((a) => now.getTime() - a.createdAt.getTime() > offerTimeoutMs(a.order.pickupAt, a.createdAt, slotSeconds));
  for (const a of late) {
    const { count } = await prisma.driverAssignment.updateMany({ where: { id: a.id, status: "SENT" }, data: { status: "EXPIRED", respondedAt: now, reason: "Pas de réponse" } });
    if (!count) continue;
    await prisma.order.updateMany({ where: { id: a.orderId, driverId: a.driverId, status: { in: OPEN } }, data: { driverId: null } });
    await notifier.staff("DRIVERS", {
      title: `Course non acceptée : ${a.order.code}`,
      body: `${a.driver.name} n'a pas répondu à temps. À réaffecter.`,
      url: "/admin/dispatch",
      tag: `assign-${a.orderId}`,
      alarm: true,
    });
  }
  return late.length;
}

export async function slotOfferSeconds(prisma: PrismaClient) {
  return (await prisma.settings.findUnique({ where: { id: 1 }, select: { slotOfferSeconds: true } }))?.slotOfferSeconds ?? DEFAULT_SLOT_OFFER_SECONDS;
}

// Réponse du livreur à une proposition : écrite seulement si elle attend encore (status SENT). D1 n'a pas de
// transactions : lire puis écrire laisserait passer une proposition retirée ou expirée entre les deux.
export async function answerAssignment(
  prisma: PrismaClient,
  id: string,
  data: { status: "ACCEPTED" | "REJECTED"; respondedAt: Date; reason?: string },
): Promise<boolean> {
  const { count } = await prisma.driverAssignment.updateMany({ where: { id, status: "SENT" }, data });
  return count > 0;
}

// Livreurs « en ligne » dont l'application ne donne plus signe de vie. Téléphone en veille, l'application ne
// parle plus mais l'alerte de course la réveille : un livreur joignable (alertes activées) a 4 h, les autres 30 min.
// Le passage est noté (autoOfflineAt) : l'application qui se réveille le remet en ligne (driverLifeSign).
export async function autoOffline(prisma: PrismaClient, now = new Date()) {
  const silentFor = (ms: number) => ({ OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - ms) } }] });
  const candidates = await prisma.driver.findMany({
    where: { online: true, ...silentFor(OFFLINE_AFTER_MS) },
    select: { id: true, employment: true, motorbike: { select: { id: true } } },
  });
  const reachable = await reachableDrivers(prisma, candidates.map((d) => d.id));
  let count = 0;
  for (const d of candidates) {
    // Écriture conditionnelle : un signe de vie arrivé entre la lecture et l'écriture garde le livreur en ligne.
    const res = await prisma.driver.updateMany({
      where: { id: d.id, online: true, ...silentFor(silenceLimitMs(reachable.has(d.id))) },
      data: { online: false, autoOfflineAt: now },
    });
    if (!res.count) continue;
    count++;
    // Salarié : sa moto du parc est rendue comme à une fin de service (gardée s'il a une course). Rendue, il devra
    // en reprendre une : pas de remise en ligne automatique.
    if (d.employment === "STAFF" && d.motorbike && (await releaseAtEndOfShift(prisma, d.id, now).catch(() => false))) {
      await prisma.driver.update({ where: { id: d.id }, data: { autoOfflineAt: null } });
    }
  }
  // Même chose pour « Disponible pour les Zed » (appel de 15 s : pas de délai prolongé ni de remise automatique).
  await prisma.driver.updateMany({ where: { zedAvailable: true, ...silentFor(OFFLINE_AFTER_MS) }, data: { zedAvailable: false } });
  return count;
}

// Livreurs qu'une alerte de course peut réveiller (application ou navigateur abonnés aux notifications).
async function reachableDrivers(prisma: PrismaClient, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  // D1 limite le nombre de paramètres d'une requête : par paquets.
  for (let i = 0; i < ids.length; i += 50) {
    const subs = await prisma.pushSubscription.findMany({ where: { role: "driver", subject: { in: ids.slice(i, i + 50) } }, select: { subject: true } });
    for (const s of subs) found.add(s.subject);
  }
  return found;
}

// Signe de vie de l'application livreur (chaque appel authentifié). Passé hors ligne par le serveur il y a peu :
// remis en ligne, sauf leasing bloqué ou salarié sans moto du parc (il doit en choisir une).
export async function driverLifeSign(prisma: PrismaClient, driverId: string, autoOfflineAt: Date | null, now = new Date()) {
  if (!autoOfflineAt) {
    await prisma.driver.update({ where: { id: driverId }, data: { lastSeenAt: now } });
    return false;
  }
  let restore = shouldRestoreOnline(autoOfflineAt, now);
  if (restore) {
    const me = await prisma.driver.findUnique({ where: { id: driverId }, select: { employment: true, vehicle: true, motorbike: { select: { id: true } } } });
    if (!me) restore = false;
    else if (me.employment === "FREELANCE") restore = !(await leaseBlockError(prisma, driverId));
    else if (!me.motorbike) restore = !(await needsMotorbike(prisma, me));
  }
  // Conditionnel : seulement si le livreur n'a rien choisi lui-même entre-temps (autoOfflineAt effacé).
  const { count } = await prisma.driver.updateMany({
    where: { id: driverId, autoOfflineAt },
    data: { lastSeenAt: now, autoOfflineAt: null, ...(restore ? { online: true } : {}) },
  });
  if (!count) await prisma.driver.update({ where: { id: driverId }, data: { lastSeenAt: now } });
  return restore && count > 0;
}

// Affectation par la répartition : l'ancienne proposition est retirée, la nouvelle envoyée au livreur.
// assignedBy : nom du membre de l'équipe qui attribue, montré dans la répartition.
export async function assignDriver(
  prisma: PrismaClient,
  notifier: Notifier,
  order: { id: string; code: string; driverId: string | null },
  driverId: string | null,
  assignedBy: string | null = null,
  now = new Date(),
) {
  if (order.driverId === driverId) return;
  // Course acceptée puis retirée au livreur : sa série (prime série, src/driverBonus.ts) repart de zéro.
  const accepted = await prisma.driverAssignment.findMany({ where: { orderId: order.id, status: "ACCEPTED" }, select: { driverId: true } });
  await breakStreak(prisma, accepted.map((a) => a.driverId));
  await prisma.driverAssignment.updateMany({ where: { orderId: order.id, status: { in: ["SENT", "ACCEPTED"] } }, data: { status: "WITHDRAWN", respondedAt: now } });
  // Nouveau livreur (ou plus personne) : rappel, confirmation et début du créneau repartent de zéro.
  await prisma.order.updateMany({ where: { id: order.id }, data: { slotReminderAt: null, slotConfirmedAt: null, slotStartedAt: null } });
  if (!driverId) return;
  // Retrait programmé dans plus de 30 min : c'est une réservation, le livreur reste libre jusqu'à l'heure.
  const pickupAt = (await prisma.order.findUnique({ where: { id: order.id }, select: { pickupAt: true } }))?.pickupAt ?? null;
  const slot = isSlotOffer(pickupAt, now);
  // Un salarié de Zedeka ne choisit pas : la course lui est attribuée d'office, sans délai de réponse.
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { employment: true } });
  if (driver?.employment === "STAFF") {
    // createdAt et respondedAt identiques : c'est ce qui signale une attribution d'office (forcedAssignment).
    await prisma.driverAssignment.create({ data: { orderId: order.id, driverId, status: "ACCEPTED", createdAt: now, respondedAt: now, assignedBy } });
    await notifier.push("driver", driverId, {
      title: slot ? `Retrait programmé ${order.code} à ${hhmm(pickupAt!)}` : `Course attribuée : ${order.code}`,
      body: slot ? "Le dispatch vous a réservé ce retrait. Vous restez libre jusqu'à l'heure." : "Le dispatch vous a attribué une course. Ouvrez l'application.",
      url: "/livreur",
      tag: `offer-${order.id}`,
      alarm: true,
    });
    if (slot) await onSlotReserved(prisma, notifier, order.id, driverId, now);
    return;
  }
  await prisma.driverAssignment.create({ data: { orderId: order.id, driverId, assignedBy } });
  const slotSeconds = slot ? await slotOfferSeconds(prisma) : 0;
  const minutes = Math.max(1, Math.round(slotSeconds / 60));
  await notifier.push("driver", driverId, {
    title: slot ? `Retrait programmé ${order.code} à ${hhmm(pickupAt!)}` : `Nouvelle course ${order.code}`,
    body: slot ? `Réservez-le : vous restez libre jusqu'à l'heure. Répondez dans les ${minutes} min.` : "Acceptez ou refusez dans les 60 secondes.",
    url: "/livreur",
    tag: `offer-${order.id}`,
    alarm: true,
    // Offre à accepter dans un délai : inutile de la délivrer après (les autres alarmes sont gardées 15 min).
    expiresIn: offerTimeoutMs(pickupAt, now, slotSeconds || undefined) / 1000,
  });
}

// Course attribuée d'office par la répartition (salarié, sans proposition à accepter) : l'affectation est créée déjà
// acceptée, à la même heure. Une course acceptée par le livreur a une réponse plus tardive. Une réservation (retrait
// programmé dans plus de 30 min) n'est pas annoncée : le livreur en est prévenu à part (rappel 45 min avant).
export const forcedAssignment = (a: { createdAt: Date; respondedAt: Date | null } | undefined, pickupAt: Date | null) =>
  !!a?.respondedAt && a.respondedAt.getTime() === a.createdAt.getTime() && !isSlotOffer(pickupAt, a.createdAt);

const statusInput = z.object({
  status: z.enum(["PICKED_UP", "DELIVERED"]),
  at: z.string().max(40).optional(),
  cashCollected: z.number().int().min(0).max(10_000_000).optional(),
  cashNote: z.string().trim().max(300).optional(),
  // Code de remise donné par le client (ex. « NZINGA 42 ») : la livraison est clôturée sur place.
  code: z.string().trim().max(24).optional(),
});

const locationInput = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional(),
  orderId: z.string().optional(),
});

const pointInput = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) });

const issueInput = z.object({
  orderId: z.string().optional(),
  kind: z.enum(Object.keys(ISSUE_KINDS) as [keyof typeof ISSUE_KINDS, ...(keyof typeof ISSUE_KINDS)[]]),
  note: z.string().trim().max(500).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

type Reply = { status: number; body: unknown; headers?: Record<string, string> };
const ok = (body: unknown): Reply => ({ status: 200, body });
const send = (res: Response, reply: Reply) => {
  if (reply.headers) res.set(reply.headers);
  res.status(reply.status).json(reply.body);
};

// Lectures de l'appli livreur (/api/livreur/…), servies par Express (driverAppRouter) et par Hono (src/front.ts) avec le
// même code. gate : contrôle commun des routes connectées (jeton livreur, compte validé et actif, session non
// révoquée) et signe de vie (driverLifeSign) ; sinon le 401 à renvoyer.
export function driverAccountReads(prisma: PrismaClient, config: { secret: string; notifier: Notifier; dispatchPhone: string }) {
  const { notifier } = config;
  return {
    async gate(req: HeadersOnly): Promise<{ driverId: string } | Reply> {
      const claims = readToken(bearer(req), config.secret);
      if (claims?.r !== "driver") return { status: 401, body: { error: "Connexion requise" } };
      const driverId = claims.s;
      const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { status: true, active: true, sessionsValidFrom: true, autoOfflineAt: true } });
      if (!driver || driver.status !== "APPROVED" || !driver.active) return { status: 401, body: { error: "Compte livreur suspendu. Appelez la répartition." } };
      if (revokedLongToken(req, config.secret, driver.sessionsValidFrom)) return { status: 401, body: { error: "Session expirée, reconnectez-vous" } };
      await driverLifeSign(prisma, driverId, driver.autoOfflineAt);
      return { driverId };
    },

    async interests(driverId: string): Promise<Reply> {
      return ok({ tools: await interestsOf(prisma, "DRIVER", driverId) });
    },

    async me(driverId: string): Promise<Reply> {
      const driver = await prisma.driver.findUniqueOrThrow({
        where: { id: driverId },
        select: { name: true, phone: true, email: true, vehicle: true, employment: true, monthlySalary: true, online: true, createdAt: true, pinHash: true, deliveryRadiusKm: true, zone: { select: { name: true } }, _count: { select: { orders: { where: { status: "DELIVERED" } } } } },
      });
      const { _count, pinHash, ...rest } = driver;
      return ok({ ...rest, hasPin: !!pinHash, delivered: _count.orders, dispatchPhone: await zedekaWhatsapp(prisma, config.dispatchPhone) });
    },

    async current(driverId: string): Promise<Reply> {
      const now = new Date();
      // Interrogé toutes les 10 s depuis la moto : les lectures sont lancées en parallèle au lieu de l'une après
      // l'autre (chacune reste une requête à la base ; les missions attendent la fiche du livreur). Le retrait des
      // propositions expirées tourne en même temps ; une proposition déjà hors délai est écartée ci-dessous, même si
      // ce retrait n'a pas encore écrit.
      const driverRow = prisma.driver.findUniqueOrThrow({
        where: { id: driverId },
        select: { online: true, deliveries: true, zedStatus: true, zedAvailable: true, employment: true, serviceCodes: true, lastLatitude: true, lastLongitude: true },
      });
      const [driver, sentOffers, mine, awaiting, zed, docs, bike, slotSeconds, lease, missions, favoriteInvites] = await Promise.all([
        driverRow,
        // Propositions : vue réduite, sans numéros ni adresse exacte (src/driverOffer.ts).
        prisma.driverAssignment.findMany({ where: { driverId, status: "SENT" }, orderBy: { createdAt: "asc" }, select: { id: true, createdAt: true, assignedBy: true, order: { select: offerSelect } } }),
        prisma.order.findMany({
          // Remise déclarée : la course attend le client, le livreur est libre pour la suivante.
          where: { driverId, status: { in: OPEN }, handedOverAt: null, assignments: { some: { driverId, status: "ACCEPTED" } } },
          orderBy: { createdAt: "asc" },
          select: {
            ...orderSelect,
            slotReminderAt: true,
            slotConfirmedAt: true,
            // Dernière affectation acceptée par ce livreur : dit si la course lui a été attribuée d'office.
            assignments: { where: { driverId, status: "ACCEPTED" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true, respondedAt: true } },
          },
        }),
        // Remises déclarées, en attente de la confirmation du client.
        prisma.order.findMany({ where: { driverId, status: "PICKED_UP", handedOverAt: { not: null } }, orderBy: { handedOverAt: "asc" }, select: orderSelect }),
        zedCurrent(prisma, notifier, driverId),
        // Pièces manquantes (bandeau de l'accueil) et moto du parc prise par un salarié.
        Promise.resolve()
          .then(() => prisma.zedDocument.findMany({ where: { driverId }, select: { kind: true, expiresAt: true } }))
          .catch(() => null),
        Promise.resolve()
          .then(() => prisma.motorbike.findUnique({ where: { driverId }, select: { plate: true, label: true } }))
          .catch(() => null),
        slotOfferSeconds(prisma),
        // Moto en leasing : état du compte pour l'accueil.
        Promise.resolve()
          .then(() => leaseSummary(prisma, driverId, now))
          .catch(() => null),
        // Missions de service (courses, gaz, lessive…) : seulement pour qui a un service dans son profil.
        driverRow.then((d) => missionsSummary(prisma, driverId, d.serviceCodes)),
        prisma.favoriteDriver.count({ where: { driverId, status: "INVITED" } }),
        expireAssignments(prisma, notifier, now),
      ]);
      const emp = driver.employment === "STAFF" ? ("STAFF" as const) : ("FREELANCE" as const);
      const offerEnds = (a: (typeof sentOffers)[number]) => a.createdAt.getTime() + offerTimeoutMs(a.order.pickupAt, a.createdAt, slotSeconds);
      const offers = sentOffers.filter((a) => offerEnds(a) >= now.getTime());
      // Retraits réservés dont l'heure est encore loin (plus de 30 min) : à part, ils n'occupent pas le livreur.
      // forced : attribuée d'office, le téléphone l'annonce (bandeau et sonnerie) au lieu de le deviner.
      const view = ({ assignments, ...o }: (typeof mine)[number]) => ({ ...withCash(o, emp), forced: forcedAssignment(assignments[0], o.pickupAt) });
      const later = (o: (typeof mine)[number]) => o.status !== "PICKED_UP" && !!o.pickupAt && o.pickupAt.getTime() - now.getTime() > PICKUP_LEAD_MS;
      const active = mine.filter((o) => !later(o));
      const scheduled = mine.filter(later).sort((a, b) => a.pickupAt!.getTime() - b.pickupAt!.getTime());
      return ok({
        deliveries: driver.deliveries,
        // Salarié : onglet « Équipe » (src/teamPresence.ts) ; indépendant : pas de tableau de l'équipe.
        employment: driver.employment,
        missions,
        zed: { status: driver.zedStatus, canApply: !driver.zedStatus && driver.employment === "FREELANCE", available: driver.zedAvailable, offer: zed.offer, ride: zed.ride, planEndsAt: zed.planEndsAt, today: zed.today },
        awaiting: awaiting.map((o) => withCash(o, emp)),
        online: driver.online,
        missingDocuments: docs ? missingDocuments(docs) : [],
        motorbike: bike,
        lease,
        serverTime: new Date().toISOString(),
        offers: offers.map((a) => ({
          id: a.id,
          expiresAt: new Date(offerEnds(a)).toISOString(),
          // Réservation d'un retrait programmé : le livreur reste libre jusqu'à l'heure.
          slot: isSlotOffer(a.order.pickupAt, a.createdAt),
          // Proposée parce que le livreur est le favori de ce restaurant ou de ce marchand.
          favorite: a.assignedBy === FAVORITE_NAME,
          order: offerView(a.order, emp, driver.lastLatitude != null && driver.lastLongitude != null ? { latitude: driver.lastLatitude, longitude: driver.lastLongitude } : null),
        })),
        active: active.map(view),
        favoriteInvites,
        scheduled: scheduled.map((o) => ({ ...view(o), releasableUntil: new Date(o.pickupAt!.getTime() - 60 * 60_000).toISOString() })),
      });
    },

    async cash(driverId: string): Promise<Reply> {
      const [orders, handovers] = await Promise.all([
        prisma.order.findMany({
          where: { driverId, ...TO_REMIT },
          orderBy: { deliveredAt: "desc" },
          select: { id: true, code: true, total: true, cashCollected: true, cashNote: true, deliveredAt: true, paymentMethod: true, paidByDriver: true, ...COST_SELECT },
        }),
        prisma.cashCollection.findMany({ where: { driverId }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, amount: true, createdAt: true, _count: { select: { orders: true } } } }),
      ]);
      const list = orders.map(({ paymentMethod, paidByDriver, subtotal, commission, discount, promoPayer, ...o }) => {
        const row = { paymentMethod, paidByDriver, subtotal, commission, discount, promoPayer, total: o.total, cashCollected: o.cashCollected };
        return { ...o, received: paymentMethod === "CASH" ? (o.cashCollected ?? o.total) : 0, advance: driverAdvance(row), amount: cashToRemit(row) };
      });
      return ok({
        total: list.reduce((s, o) => s + o.amount, 0),
        advances: list.reduce((s, o) => s + o.advance, 0),
        orders: list,
        handovers: handovers.map(({ _count, ...h }) => ({ ...h, orders: _count.orders })),
      });
    },

    async earnings(driverId: string): Promise<Reply> {
      const since = new Date(Date.now() - 62 * 24 * 60 * 60_000);
      const orders = await prisma.order.findMany({
        where: { driverId: driverId, status: "DELIVERED", deliveredAt: { gte: since } },
        orderBy: { deliveredAt: "desc" },
        select: { id: true, code: true, type: true, driverEarning: true, driverBonus: true, driverBonusKinds: true, deliveredAt: true, zone: { select: { name: true } } },
      });
      const [{ feeMode, zedekaShare, ...driver }, subs, settings] = await Promise.all([
        prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { employment: true, monthlySalary: true, feeMode: true, zedekaShare: true } }),
        prisma.driverSubscription.findMany({ where: { driverId: driverId }, select: { endsAt: true } }),
        getSettings(prisma),
      ]);
      // Part de Zedeka (indépendants) : pourcentage ou abonnement, montrée au livreur.
      const fee = driver.employment === "FREELANCE" ? feeSummary({ feeMode, zedekaShare }, settings, subs) : null;
      return ok({ ...earningsSummary(orders), ...driver, fee, recent: orders.slice(0, 30) });
    },

    async today(driverId: string): Promise<Reply> {
      const start = startOfLomeDay(new Date());
      const [rated, done, cash, rides, settings] = await Promise.all([
        prisma.order.aggregate({ where: { driverId, driverRating: { not: null } }, _avg: { driverRating: true } }),
        prisma.order.findMany({
          where: { driverId, status: "DELIVERED", deliveredAt: { gte: start } },
          orderBy: { deliveredAt: "desc" },
          select: { id: true, code: true, type: true, driverEarning: true, driverBonus: true, driverBonusKinds: true, deliveredAt: true, address: true, restaurant: { select: { name: true } } },
        }),
        prisma.order.findMany({ where: { driverId, ...TO_REMIT }, select: { total: true, cashCollected: true, paymentMethod: true, paidByDriver: true, ...COST_SELECT } }),
        // Courses Zed terminées : celles du jour pour les compteurs, les dernières pour la liste.
        prisma.zedRide.findMany({
          where: { driverId, status: "COMPLETED" },
          orderBy: { completedAt: "desc" },
          take: 30,
          select: { id: true, code: true, landmark: true, destination: true, completedAt: true, price: true, rating: true },
        }),
        getSettings(prisma),
      ]);
      const zedToday = rides.filter((r) => r.completedAt && r.completedAt >= start);
      const zedRated = rides.filter((r) => r.rating !== null);
      return ok({
        rating: rated._avg.driverRating ? Math.round(rated._avg.driverRating * 10) / 10 : null,
        count: done.length,
        earnings: done.reduce((s, o) => s + o.driverEarning, 0),
        cash: cash.reduce((s, o) => s + cashToRemit(o), 0),
        // Heure limite de remise des espèces (contrat), null s'il n'y en a pas.
        cashRemitHour: settings.cashRemitHour >= 1 && settings.cashRemitHour <= 23 ? settings.cashRemitHour : null,
        done,
        zed: {
          count: zedToday.length,
          prices: zedToday.reduce((s, r) => s + (r.price ?? 0), 0),
          rating: zedRated.length ? Math.round((zedRated.reduce((s, r) => s + (r.rating ?? 0), 0) / zedRated.length) * 10) / 10 : null,
          recent: rides.slice(0, 5),
        },
      });
    },

    async history(driverId: string): Promise<Reply> {
      return ok(
        await prisma.order.findMany({
          where: { driverId, status: { in: ["DELIVERED", "CANCELLED"] } },
          orderBy: { createdAt: "desc" },
          take: 50,
          select: { id: true, code: true, type: true, status: true, total: true, driverEarning: true, driverBonus: true, driverBonusKinds: true, address: true, deliveredAt: true, cancelledAt: true, restaurant: { select: { name: true } } },
        }),
      );
    },
  };
}

export function driverAppRouter(prisma: PrismaClient, config: Config) {
  const router = Router();
  const { notifier } = config;
  const account = driverAccountReads(prisma, { secret: config.secret, notifier, dispatchPhone: config.dispatchPhone });

  // Identité vérifiée (PIN ou code SMS). Candidature pas encore validée, refusée ou compte suspendu :
  // on montre où elle en est, sans ouvrir l'application.
  async function open(
    res: Response,
    driver: { id: string; name: string; phone: string; status: string; active: boolean; createdAt: Date; pinHash: string | null; deliveries?: boolean; zedStatus?: string | null; signupDocuments?: string | null },
  ) {
    if (driver.status !== "APPROVED" || !driver.active) {
      const status = driver.status === "APPROVED" ? "SUSPENDED" : driver.status;
      // Conducteur Zed inscrit seul : l'écran de candidature parle de son dossier Zed.
      const zed = driver.deliveries === false && Boolean(driver.zedStatus);
      // Livreur inscrit seul : les pièces à apporter au bureau, rappelées tant que le dossier attend.
      const documents = !zed && status === "PENDING" ? parseDocuments(driver.signupDocuments) : [];
      res.json({ application: { name: driver.name, status, createdAt: driver.createdAt, ...(zed ? { zed: true } : {}), ...(documents.length ? { documents } : {}) } });
      return;
    }
    await prisma.driver.update({ where: { id: driver.id }, data: { lastSeenAt: new Date() } });
    res.json({
      token: issueToken(config.secret, Date.now(), "driver", driver.id, CUSTOMER_TOKEN_TTL_MS),
      driver: { name: driver.name, phone: driver.phone, hasPin: !!driver.pinHash },
    });
  }

  router.post("/otp/request", async (req, res) => {
    const parsed = z.object({ phone: phoneInput }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const { phone } = parsed.data;
    const driver = await driverByPhone(prisma, phone);
    if (!driver) {
      res.status(404).json({ error: "Aucun livreur n'est inscrit avec ce numéro.", apply: true });
      return;
    }
    const result = await requestOtp(prisma, config, otpKey(phone), phone, "L'envoi des codes n'est pas encore disponible. Appelez la répartition.");
    if (!result.ok) {
      res.status(result.status).json(result.body);
      return;
    }
    res.json(result.body);
  });

  router.post("/otp/verify", async (req, res) => {
    const parsed = z.object({ phone: phoneInput, code: z.string().trim().regex(/^\d{6}$/, "Le code a 6 chiffres") }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const { phone, code } = parsed.data;
    const checked = await verifyOtp(prisma, config, otpKey(phone), phone, code);
    if (!checked.ok) {
      res.status(checked.status).json(checked.body);
      return;
    }
    const driver = await driverByPhone(prisma, phone);
    if (!driver) {
      res.status(404).json({ error: "Aucun livreur n'est inscrit avec ce numéro.", apply: true });
      return;
    }
    // Code SMS vérifié : le livreur peut choisir un nouveau PIN sans l'ancien pendant quelques minutes.
    await prisma.driver.update({ where: { id: driver.id }, data: { ...PIN_CLEAR, pinResetUntil: new Date(Date.now() + PIN_RESET_WINDOW_MS) } });
    open(res, driver);
  });

  // Connexion par numéro et code PIN, comme les clients.
  // Avec le numéro ou l'e-mail du compte.
  router.post("/pin/login", async (req, res) => {
    const pin = z.string().regex(/^\d{4}$/, "Le code PIN a 4 chiffres");
    const parsed = z.union([z.object({ phone: phoneInput, pin }), z.object({ email: emailInput, pin })]).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: plainError(parsed.error) });
      return;
    }
    const driver = "phone" in parsed.data ? await driverByPhone(prisma, parsed.data.phone) : await prisma.driver.findUnique({ where: { email: parsed.data.email } });
    // Même réponse pour un compte inconnu ou un PIN faux : on ne révèle pas quels numéros ou e-mails sont inscrits.
    const wrong = "Identifiant ou code PIN incorrect";
    if (!driver) {
      res.status(400).json({ error: wrong });
      return;
    }
    if (!driver.pinHash) {
      res.status(400).json({ error: "Pas encore de code PIN pour ce compte. Recevez un code par SMS pour le créer, ou demandez-le à la répartition.", noPin: true });
      return;
    }
    // Essai réservé avant la comparaison, blocage croissant, SMS au livreur après 10 essais faux (src/pin.ts).
    const pinHash = driver.pinHash;
    const checked = await checkPinAttempt(prisma.driver as unknown as PinTable, driver.id, driver, () => checkPin(parsed.data.pin, pinHash), (n) =>
      config.notifier.sms(driver.phone, pinAlertSms(n)),
    );
    if (!checked.ok) {
      if (!checked.locked) res.status(400).json({ error: wrong });
      else if (checked.untilCode) res.status(429).json({ error: "Code PIN bloqué après trop d'essais. Choisissez « Code PIN oublié » pour recevoir un code SMS et le débloquer.", locked: true });
      else res.status(429).json({ error: `Trop d'essais. Réessayez dans ${waitText(checked.minutes)} ou choisissez « Code PIN oublié ».` });
      return;
    }
    open(res, driver);
  });

  // PIN oublié par e-mail : code envoyé à l'adresse du livreur. Réponse identique si l'adresse est inconnue.
  router.post("/email/request", async (req, res) => {
    const parsed = z.object({ email: emailInput }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: plainError(parsed.error) });
      return;
    }
    const { email } = parsed.data;
    const driver = await prisma.driver.findUnique({ where: { email }, select: { id: true } });
    if (!driver) {
      if (!config.email && !config.devCodes) {
        res.status(503).json({ error: "L'envoi par e-mail n'est pas encore disponible. Recevez le code par SMS." });
        return;
      }
      res.json({ email, expiresInMinutes: 10 });
      return;
    }
    const en = langOf(req) === "en";
    const result = await requestEmailOtp(prisma, config, emailKey(email), email, (code) =>
      en
        ? { subject: `Your Zedeka rider code: ${code}`, text: `Your Zedeka code is ${code}. It is valid for 10 minutes.\n\nIf you didn't ask for it, ignore this email: your PIN stays the same.` }
        : { subject: `Votre code Zedeka Livreur : ${code}`, text: `Votre code Zedeka est ${code}. Il est valable 10 minutes.\n\nSi vous ne l'avez pas demandé, ignorez cet e-mail : votre code PIN ne change pas.` },
    );
    if (!result.ok) {
      res.status(result.status).json(result.body);
      return;
    }
    res.json({ email, ...result.body });
  });

  router.post("/email/verify", async (req, res) => {
    const parsed = z.object({ email: emailInput, code: z.string().trim().regex(/^\d{6}$/, "Le code a 6 chiffres") }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: plainError(parsed.error) });
      return;
    }
    const { email, code } = parsed.data;
    const checked = await verifyOtp(prisma, { secret: config.secret, devCodes: config.devCodes }, emailKey(email), email, code);
    if (!checked.ok) {
      res.status(checked.status).json(checked.body);
      return;
    }
    const driver = await prisma.driver.findUnique({ where: { email } });
    if (!driver) {
      res.status(400).json({ error: "Code expiré. Demandez-en un nouveau." });
      return;
    }
    await prisma.driver.update({ where: { id: driver.id }, data: { ...PIN_CLEAR, pinResetUntil: new Date(Date.now() + PIN_RESET_WINDOW_MS) } });
    open(res, driver);
  });

  zedSignupRoutes(router, prisma, config);
  driverSignupRoutes(router, prisma, config);

  // Toutes les routes suivantes exigent un livreur validé et actif ; chaque appel vaut signe de vie.
  router.use(async (req, res, next) => {
    const gate = await account.gate(req);
    if ("status" in gate) {
      send(res, gate);
      return;
    }
    res.locals.driverId = gate.driverId;
    next();
  });
  // Solde des gains et bouton « Retirer » (PORTEFEUILLE.md §10) : refusé tant que des espèces ne sont pas remises.
  router.use(proWalletRouter(prisma, { notifier, provider: config.payments ?? null }, driverWalletAccess(prisma)));

  pushRoutes(router, prisma, notifier, "driver", (res) => res.locals.driverId, "/livreur", config.secret);
  // Messagerie écrite avec le client de la course (src/chat.ts).
  driverChatRoutes(router, prisma, notifier);
  // Appli d'équipe : statut à la main (tous), tableau de l'équipe (salariés seulement), src/teamPresence.ts.
  teamBoardDriverRoutes(router, prisma);
  // Conversation de l'équipe (salariés seulement), src/teamChat.ts.
  teamChatDriverRoutes(router, prisma, { files: config.files ?? memoryStore(), notifier });
  // Appel dans l'appli avec le client, par Internet (src/voiceCall.ts).
  driverCallRoutes(router, prisma, notifier, config.calls ?? {});
  // Appels directs (src/directCall.ts) : « Appeler Zedeka », collègues salariés, appels de l'équipe.
  // Bandeau d'appel entrant séparé de celui des courses : /calls/direct-incoming.
  mountDirectCallRoutes(router, prisma, notifier, config.calls ?? {}, (res) => ({ party: { kind: "DRIVER", id: res.locals.driverId as string }, user: res.locals.driverId as string }), { incomingPath: "/calls/direct-incoming" });

  // Itinéraire de l'écran « Naviguer » (course, course Zed, mission) : de la position du livreur au point d'arrivée.
  router.get("/route", async (req, res) => {
    const from = parsePoint(req.query.from);
    const to = parsePoint(req.query.to);
    if (!from || !to) {
      res.status(400).json({ error: "Points de départ et d'arrivée invalides" });
      return;
    }
    if (kmBetween(from, to) > MAX_ROUTE_KM) {
      res.status(400).json({ error: "Arrivée trop éloignée pour un itinéraire" });
      return;
    }
    try {
      const route = await fetchRoute(from, to, { baseUrl: config.routingUrl, fetcher: config.routeFetcher, timeoutMs: config.routeTimeoutMs });
      if (!route) {
        res.status(404).json({ error: "Aucun itinéraire trouvé" });
        return;
      }
      res.set("Cache-Control", "private, max-age=60").json(route);
    } catch {
      res.status(503).json({ error: "Itinéraire indisponible pour le moment" });
    }
  });
  zedDriverRoutes(router, prisma, config);

  // Livraison reçue par un appel au livreur : il la saisit en entier (src/driverParcel.ts). Types de colis du formulaire.
  router.get("/parcels/options", async (_req, res) => {
    const categories = await prisma.parcelCategory.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
    res.json({ categories });
  });
  // preview: true : seulement le prix de la grille, à montrer avant de valider.
  router.post("/parcels", async (req, res) => {
    const parsed = driverParcelInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const out = await createDriverParcel(prisma, notifier, res.locals.driverId, parsed.data, config.frontendOrigin ?? "");
      if (out.preview) {
        res.json(out);
        return;
      }
      res.status(out.duplicate ? 200 : 201).json({ id: out.order.id, code: out.order.code, total: out.order.total, duplicate: out.duplicate, driverPriced: out.driverPriced, gridFee: out.gridFee, message: out.message ?? null });
    } catch (e) {
      sendError(res, e);
    }
  });
  driverKitRoutes(router, prisma, config);
  driverLeaseRoutes(router, prisma, config);
  // Défis : objectifs de livraisons en cours et primes (versées par l'équipe).
  router.get("/challenges", async (_req, res) => {
    res.json(await driverChallenges(prisma, res.locals.driverId));
  });
  driverSchoolRoutes(router, prisma, config);
  driverFinanceRoutes(router, prisma, config);
  serviceProviderRoutes(router, prisma, notifier);

  // Choisir ou changer son PIN : l'ancien est demandé, sauf juste après un code SMS vérifié.
  router.put("/me/pin", async (req, res) => {
    const parsed = z.object({ pin: newPinInput, currentPin: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const driverId: string = res.locals.driverId;
    const driver = await prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { pinHash: true, pinResetUntil: true } });
    const fresh = driver.pinResetUntil && driver.pinResetUntil.getTime() > Date.now();
    if (driver.pinHash && !fresh) {
      if (!parsed.data.currentPin || !(await checkPin(parsed.data.currentPin, driver.pinHash))) {
        res.status(400).json({ error: "Code PIN actuel incorrect" });
        return;
      }
    }
    // Nouveau PIN : les autres appareils connectés sont déconnectés, celui-ci reçoit un nouveau jeton.
    const now = Date.now();
    await prisma.driver.update({
      where: { id: driverId },
      data: { pinHash: await hashPin(parsed.data.pin), ...PIN_CLEAR, pinResetUntil: null, sessionsValidFrom: new Date(now) },
    });
    res.json({ ok: true, hasPin: true, token: issueToken(config.secret, now, "driver", driverId, CUSTOMER_TOKEN_TTL_MS) });
  });

  // Téléphone perdu : tous les jetons du livreur cessent de marcher, et les alertes ne partent plus vers ses appareils.
  router.post("/sessions/logout-all", async (_req, res) => {
    const driverId: string = res.locals.driverId;
    await prisma.driver.update({ where: { id: driverId }, data: { sessionsValidFrom: new Date(), online: false, autoOfflineAt: null } });
    await prisma.pushSubscription.deleteMany({ where: { role: "driver", subject: driverId } });
    res.status(204).end();
  });

  // Supprimer son compte depuis l'application (exigé par Google Play et l'App Store) : mêmes règles que la
  // suppression depuis l'admin (deleteDriverAccount).
  router.delete("/me", async (_req, res) => {
    const result = await deleteDriverAccount(prisma, config.files, res.locals.driverId as string, "self");
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(204).end();
  });

  // Version de l'appli Android à l'ouverture (écrans de mise à jour validés le 28/12).
  router.post(
    "/app-version",
    versionHandler(prisma, "DRIVER", async (res) => {
      const d = await prisma.driver.findUnique({ where: { id: res.locals.driverId as string }, select: { id: true, name: true, phone: true } });
      return d ? { id: d.id, name: d.name, phone: d.phone } : null;
    }),
  );

  // « Me prévenir » des outils pas encore ouverts (page Plus du livreur, écran validé le 25/12).
  router.get("/interests", async (_req, res) => {
    send(res, await account.interests(res.locals.driverId as string));
  });
  router.post("/interests", async (req, res) => {
    const parsed = toolInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Outil inconnu" });
    const d = await prisma.driver.findUniqueOrThrow({ where: { id: res.locals.driverId as string }, select: { name: true, phone: true } });
    res.json({ tools: await noteInterest(prisma, { type: "DRIVER", id: res.locals.driverId as string, name: d.name, phone: d.phone }, parsed.data.tool) });
  });

  router.get("/me", async (_req, res) => {
    send(res, await account.me(res.locals.driverId as string));
  });

  // Rayon de livraison (src/deliveryRadius.ts) : l'indépendant le choisit ; celui d'un salarié est réglé par l'équipe.
  router.put("/me/radius", async (req, res) => {
    const parsed = z.object({ km: radiusInput }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const driverId: string = res.locals.driverId;
    const me = await prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { employment: true } });
    if (me.employment === "STAFF") {
      res.status(403).json({ error: "Votre rayon de livraison est réglé par la répartition de Zedeka. Appelez-la pour le changer." });
      return;
    }
    const d = await prisma.driver.update({ where: { id: driverId }, data: { deliveryRadiusKm: parsed.data.km }, select: { deliveryRadiusKm: true } });
    res.json(d);
  });

  router.patch("/online", async (req, res) => {
    const parsed = z.object({ online: z.boolean(), motorbikeId: z.string().max(60).optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const driverId: string = res.locals.driverId;
    try {
      const me = await prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { employment: true, vehicle: true } });
      // Leasing trop en retard (réglage) : pas de mise en ligne avant le paiement.
      const leaseBlock = parsed.data.online && me.employment === "FREELANCE" ? await leaseBlockError(prisma, driverId) : null;
      if (leaseBlock) {
        res.status(402).json({ error: leaseBlock, leaseBlocked: true });
        return;
      }
      if (parsed.data.online && me.employment === "STAFF") {
        // Salarié : il commence son service avec une moto du parc (celle qu'il choisit, ou celle qu'il a déjà).
        const held = await prisma.motorbike.findUnique({ where: { driverId }, select: { id: true } });
        if (parsed.data.motorbikeId && parsed.data.motorbikeId !== held?.id) await assignMotorbike(prisma, parsed.data.motorbikeId, driverId, null);
        else if (!held && (await needsMotorbike(prisma, me))) {
          res.status(409).json({ error: "Choisissez la moto du parc avec laquelle vous travaillez", needsMotorbike: true });
          return;
        }
      }
      const d = await prisma.driver.update({ where: { id: driverId }, data: { online: parsed.data.online, autoOfflineAt: null }, select: { online: true } });
      // Fin de service : la moto du parc est rendue (gardée tant qu'une course est en cours).
      if (!parsed.data.online && me.employment === "STAFF") await releaseAtEndOfShift(prisma, driverId);
      res.json(d);
    } catch (e) {
      if (e instanceof HttpError) {
        res.status(e.status).json({ error: e.message });
        return;
      }
      throw e;
    }
  });

  // Primes du moment (src/driverBonus.ts) : pluie déclarée et série en cours.
  router.get("/bonus", async (_req, res) => {
    const driverId: string = res.locals.driverId;
    const [s, d] = await Promise.all([getSettings(prisma), prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { deliveryStreak: true, employment: true } })]);
    const staff = d.employment === "STAFF";
    // Salarié : pluie et série seulement si l'équipe les lui accorde ; primes de son contrat avec ses compteurs.
    const rainStreak = !staff || s.staffRainStreak;
    res.json({
      raining: s.raining,
      rainBonus: rainStreak ? s.rainBonus : 0,
      streak: d.deliveryStreak,
      streakLength: s.streakLength,
      streakBonus: rainStreak ? s.streakBonus : 0,
      contract: staff
        ? {
            ...(await deliveredCounts(prisma, driverId, new Date())),
            tenthRank: s.staffTenthRank,
            tenthMin: s.staffTenthMin,
            tier1Rank: s.staffDayTier1Rank,
            tier1Bonus: s.staffDayTier1Bonus,
            tier2Rank: s.staffDayTier2Rank,
            tier2Bonus: s.staffDayTier2Bonus,
            monthRank: s.staffMonthRank,
            monthBonus: s.staffMonthBonus,
          }
        : null,
    });
  });

  // « Il pleut » signalé par un livreur : l'équipe est alertée et active la prime pluie dans la répartition.
  // Le livreur ne l'active pas lui-même (sinon n'importe qui la déclencherait).
  router.post("/rain", async (_req, res) => {
    const driverId: string = res.locals.driverId;
    const [s, d] = await Promise.all([getSettings(prisma), prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { name: true } })]);
    if (s.raining) {
      res.json({ ok: true, raining: true });
      return;
    }
    await notifier.staff("DRIVERS", { title: "Pluie signalée", body: `${d.name} signale qu'il pleut. Activez la prime pluie dans la répartition si c'est confirmé.`, url: "/admin/dispatch", tag: "rain-report" });
    res.json({ ok: true, raining: false });
  });

  // État courant : courses proposées (à accepter) et courses acceptées en cours. Interrogé toutes les 10 s.
  router.get("/current", async (_req, res) => {
    send(res, await account.current(res.locals.driverId as string));
  });

  // Livreur favori : invitations des restaurants et marchands, et ceux dont il est le favori (src/favorites.ts).
  router.get("/favorites", async (_req, res) => {
    res.json(await driverFavorites(prisma, res.locals.driverId));
  });
  router.post("/favorites/:id/:answer", async (req, res) => {
    const answer = req.params.answer;
    if (answer !== "accept" && answer !== "decline" && answer !== "leave") {
      res.status(404).json({ error: "Introuvable" });
      return;
    }
    try {
      await answerFavorite(prisma, notifier, res.locals.driverId, req.params.id, answer);
      res.json(await driverFavorites(prisma, res.locals.driverId));
    } catch (e) {
      if (e instanceof FavoriteError) {
        res.status(e.status).json({ error: e.message });
        return;
      }
      throw e;
    }
  });

  async function ownAssignment(id: string, driverId: string) {
    const a = await prisma.driverAssignment.findUnique({ where: { id }, include: { order: { select: { id: true, code: true, driverId: true, status: true, pickupAt: true } }, driver: { select: { name: true } } } });
    if (!a || a.driverId !== driverId) throw new HttpError(404, "Course introuvable");
    // Commande annulée ou livrée entre-temps : la proposition ne vaut plus (audit du 15 décembre 2026).
    if (!OPEN.includes(a.order.status)) throw new HttpError(409, a.order.status === "CANCELLED" ? "Commande annulée : la course a été retirée" : "Cette course ne vous est plus proposée");
    if (a.status !== "SENT") throw new HttpError(409, a.status === "EXPIRED" ? "Délai dépassé : la course a été retirée" : "Cette course ne vous est plus proposée");
    return a;
  }

  router.post("/assignments/:id/accept", async (req, res) => {
    try {
      const a = await ownAssignment(req.params.id, res.locals.driverId);
      const now = new Date();
      const pickupAt = a.order.pickupAt;
      const slot = isSlotOffer(pickupAt, a.createdAt);
      if (now.getTime() - a.createdAt.getTime() > offerTimeoutMs(pickupAt, a.createdAt, slot ? await slotOfferSeconds(prisma) : undefined)) {
        await expireAssignments(prisma, notifier);
        throw new HttpError(409, "Délai dépassé : la course a été retirée");
      }
      // Réservation : pas deux retraits réservés à moins d'1 h d'écart (une affectation à la main peut le proposer).
      if (slot) {
        const clash = await prisma.order.count({
          where: {
            id: { not: a.orderId },
            driverId: a.driverId,
            status: { in: OPEN },
            handedOverAt: null,
            pickupAt: { gt: new Date(pickupAt!.getTime() - SLOT_GAP_MS), lt: new Date(pickupAt!.getTime() + SLOT_GAP_MS) },
          },
        });
        if (clash) throw new HttpError(409, "Vous avez déjà un retrait réservé à moins d'une heure de celui-ci");
      }
      // Écrite seulement si la proposition est toujours en attente : retirée par la répartition ou expirée entre-temps,
      // elle ne redevient pas « acceptée » (sinon le livreur garderait l'accès à la course d'un autre).
      if (!(await answerAssignment(prisma, a.id, { status: "ACCEPTED", respondedAt: now }))) throw new HttpError(409, "Cette course ne vous est plus proposée");
      // Annulée pendant l'acceptation : l'annulation a pu passer juste avant, sans voir cette acceptation.
      const still = await prisma.order.findUnique({ where: { id: a.orderId }, select: { status: true } });
      if (!still || !OPEN.includes(still.status)) {
        await prisma.driverAssignment.updateMany({ where: { id: a.id, status: "ACCEPTED" }, data: { status: "WITHDRAWN", respondedAt: now } });
        throw new HttpError(409, "Commande annulée : la course a été retirée");
      }
      if (slot) {
        await onSlotReserved(prisma, notifier, a.orderId, a.driverId, now);
        void notifier.staff("DRIVERS", { title: `Retrait réservé : ${a.order.code}`, body: `${a.driver.name} fera le retrait de ${hhmm(pickupAt!)}.`, url: `/admin/commandes/${a.orderId}`, tag: `assign-${a.orderId}` });
      } else {
        void notifier.staff("DRIVERS", { title: `Course acceptée : ${a.order.code}`, body: `${a.driver.name} est en route.`, url: `/admin/commandes/${a.orderId}`, tag: `assign-${a.orderId}` });
      }
      res.json({ orderId: a.orderId, slot });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post("/assignments/:id/reject", async (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3, "Indiquez la raison du refus").max(200) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const a = await ownAssignment(req.params.id, res.locals.driverId);
      if (!(await answerAssignment(prisma, a.id, { status: "REJECTED", reason: parsed.data.reason, respondedAt: new Date() }))) throw new HttpError(409, "Cette course ne vous est plus proposée");
      await prisma.order.updateMany({ where: { id: a.orderId, driverId: a.driverId }, data: { driverId: null } });
      // Course d'un favori refusée : le favori suivant (ou la demande ouverte) tout de suite, sans attendre la minute.
      if (a.assignedBy === FAVORITE_NAME) void favoriteDispatch(prisma, notifier).catch((e) => console.error("livreurs favoris", e));
      await notifier.staff("DRIVERS", { title: `Course refusée : ${a.order.code}`, body: `${a.driver.name} : ${parsed.data.reason}`, url: "/admin/dispatch", tag: `assign-${a.orderId}`, alarm: true });
      res.json({ ok: true });
    } catch (e) {
      sendError(res, e);
    }
  });

  // Retrait réservé : « Je confirme » (rappel 45 min avant) et désistement (jusqu'à 1 h avant).
  router.post("/orders/:id/slot/confirm", async (req, res) => {
    try {
      if (!(await confirmSlot(prisma, String(req.params.id), res.locals.driverId))) throw new HttpError(404, "Course introuvable");
      res.json({ ok: true });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post("/orders/:id/slot/release", async (req, res) => {
    try {
      const r = await releaseSlot(prisma, notifier, String(req.params.id), res.locals.driverId);
      if (r === "NOT_FOUND") throw new HttpError(404, "Course introuvable");
      if (r === "TOO_LATE") throw new HttpError(409, "Moins d'une heure avant le retrait : signalez-le avec « Un problème ? », l'équipe s'en occupe");
      res.json({ ok: true });
    } catch (e) {
      sendError(res, e);
    }
  });

  async function ownOrder(id: string, driverId: string) {
    const order = await prisma.order.findFirst({ where: { id, assignments: { some: { driverId, status: "ACCEPTED" } } }, select: { ...orderSelect, driverId: true } });
    if (!order) throw new HttpError(404, "Course introuvable");
    return order;
  }

  router.get("/orders/:id", async (req, res) => {
    try {
      const order = await ownOrder(req.params.id, res.locals.driverId);
      res.json({ ...withCash(order, await employmentOf(prisma, res.locals.driverId)), mine: order.driverId === res.locals.driverId });
    } catch (e) {
      sendError(res, e);
    }
  });

  // Étapes validées par le livreur. Idempotent : une étape rejouée depuis la file hors connexion ne fait rien.
  router.post("/orders/:id/status", async (req, res) => {
    const parsed = statusInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const driverId: string = res.locals.driverId;
      const data = parsed.data;
      const view = await ownOrder(req.params.id, driverId);
      if (view.driverId !== driverId) throw new HttpError(409, "La répartition a confié cette course à un autre livreur");
      const handedOver = data.status === "DELIVERED" && !!view.handedOverAt;
      if (view.status === data.status || (data.status === "PICKED_UP" && view.status === "DELIVERED") || (handedOver && !data.code)) {
        res.json(withCash(view, await employmentOf(prisma, driverId)));
        return;
      }
      if (view.status === "CANCELLED") throw new HttpError(409, "Commande annulée");
      if (!canDriverMove(view.type, view.status, data.status, view.storeSale)) {
        throw new HttpError(
          409,
          view.type === "FOOD" && view.status === "PENDING"
            ? "Le restaurant n'a pas encore accepté la commande"
            : view.storeSale && data.status === "PICKED_UP"
              ? "La boutique n'a pas encore préparé le paquet"
              : "Étape impossible pour cette commande",
        );
      }
      const current = await prisma.order.findUniqueOrThrow({ where: { id: view.id } });
      // Heure de l'appareil ramenée à une heure plausible (src/driver.ts) : jamais avant l'étape précédente.
      const accepted = await prisma.driverAssignment.findFirst({ where: { orderId: view.id, driverId, status: "ACCEPTED" }, orderBy: { respondedAt: "desc" }, select: { respondedAt: true } });
      const now = new Date();
      const at = eventTime(data.at, now, data.status === "DELIVERED" ? (current.pickedUpAt ?? accepted?.respondedAt) : accepted?.respondedAt);
      const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { name: true } });
      const who = driver?.name ?? "Le livreur";
      if (data.status === "PICKED_UP") {
        const update = await statusUpdate(prisma, current, "PICKED_UP");
        update.pickedUpAt = at;
        // Écrite seulement si la commande n'a pas changé entre-temps (annulée, déjà récupérée).
        const { count } = await prisma.order.updateMany({ where: { id: view.id, status: current.status }, data: update as never });
        if (!count) throw new HttpError(409, "La commande vient de changer : rechargez la course");
        const picked = await prisma.order.findUniqueOrThrow({ where: { id: view.id } });
        notifyCustomer(notifier, picked, "PICKED_UP");
        void notifier.staff("DRIVERS", { title: `Récupérée : ${view.code}`, body: `${who} a récupéré la commande.`, url: `/admin/commandes/${view.id}`, tag: `step-${view.id}` });
      } else {
        // Espèces : déclarées à la remise, une seule fois.
        const cash: { cashCollected?: number; cashNote?: string | null; paymentMethod?: "CASH" } = {};
        // Encaissement demandé : écrit seulement si le client n'a pas payé en ligne entre-temps (sinon payé deux fois).
        const due0 = handedOver ? 0 : cashDue(current);
        if (!handedOver) {
          const due = due0;
          const problem = checkCash(due, data.cashCollected, data.cashNote);
          if (problem) throw new HttpError(400, problem);
          if (due) {
            // nosemgrep: express-data-exfiltration -- champs fixes, déjà validés par le schéma zod.
            Object.assign(cash, { cashCollected: data.cashCollected, cashNote: data.cashCollected !== due ? data.cashNote : null });
            // Mobile money pas confirmé à la remise : payé en espèces au livreur, la commande passe en espèces.
            if (current.paymentMethod === "MOBILE_MONEY") cash.paymentMethod = "CASH";
          }
          // Commande en espèces déjà payée (case « payé » cochée avant la remise) : le livreur n'a rien reçu, et
          // l'écran Finances ne doit pas lui réclamer le total.
          else if (current.paymentMethod === "CASH") Object.assign(cash, { cashCollected: 0, cashNote: null });
        }
        if (data.code) {
          const tried = await tryDeliveryCode(prisma, notifier, current, data.code, who);
          if (!tried.ok) throw new HttpError(tried.left ? 400 : 429, tried.left ? "Code incorrect : demandez au client le code affiché dans son suivi" : CODE_LOCKED_MESSAGE);
        }
        const handedOverAt = current.handedOverAt ?? at;
        // Écrite seulement si la commande est toujours en route (pas annulée ni clôturée entre-temps).
        const { count } = await prisma.order.updateMany({ where: { id: view.id, status: "PICKED_UP", ...(due0 ? { paymentStatus: "UNPAID" as const } : {}) }, data: { ...cash, handedOverAt, pickedUpAt: current.pickedUpAt ?? at } });
        if (!count) throw new HttpError(409, "La commande vient de changer : rechargez la course");
        // Heure du serveur à la réception de la remise : la clôture automatique compte d'ici (src/receipt.ts).
        if (!current.handedOverAt) await stampOnce(prisma, view.id, "handedOverReceivedAt", now);
        const after = await prisma.order.findUniqueOrThrow({ where: { id: view.id } });
        // Bon code, ou ancienne commande sans code : clôturée tout de suite. Sinon le client confirme.
        const closing = !!data.code || !current.deliveryCode;
        if (closing) await closeDelivery(prisma, notifier, after, data.code ? "CODE" : "DRIVER");
        else if (!handedOver) notifyCustomer(notifier, after, "HANDED_OVER");
        if (!handedOver) {
          void notifier.staff("DRIVERS", {
            title: `${closing ? "Livrée" : "Remise"} : ${view.code}`,
            body: closing ? `${who} a livré la commande.` : `${who} a remis la commande, en attente de la confirmation du client.`,
            url: `/admin/commandes/${view.id}`,
            tag: `step-${view.id}`,
          });
        }
        if (cash.cashNote) {
          await notifier.staff("FINANCE", {
            title: `Écart d'espèces : ${view.code}`,
            body: `Reçu ${formatFcfa(data.cashCollected ?? 0)} au lieu de ${formatFcfa(view.total)} : ${cash.cashNote}`,
            url: `/admin/commandes/${view.id}`,
            tag: `cash-${view.id}`,
          });
        }
      }
      res.json(withCash(await prisma.order.findUniqueOrThrow({ where: { id: view.id }, select: orderSelect }), await employmentOf(prisma, driverId)));
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post("/location", async (req, res) => {
    const parsed = locationInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const driverId: string = res.locals.driverId;
    const { latitude, longitude, accuracy, orderId } = parsed.data;
    const order = orderId ? await prisma.order.findFirst({ where: { id: orderId, driverId }, select: { id: true } }) : null;
    const now = new Date();
    await prisma.$transaction([
      prisma.driverLocation.create({ data: { driverId, orderId: order?.id ?? null, latitude, longitude, accuracy: accuracy ?? null } }),
      prisma.driver.update({ where: { id: driverId }, data: { lastLatitude: latitude, lastLongitude: longitude, lastLocationAt: now, lastSeenAt: now } }),
    ]);
    res.status(201).json({ ok: true });
  });

  router.post("/issues", async (req, res) => {
    const parsed = issueInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const driverId: string = res.locals.driverId;
    const { orderId, kind, note, latitude, longitude } = parsed.data;
    const order = orderId ? await prisma.order.findFirst({ where: { id: orderId, driverId }, select: { id: true, code: true } }) : null;
    const issue = await prisma.driverIssue.create({ data: { driverId, orderId: order?.id ?? null, kind, note: note || null, latitude: latitude ?? null, longitude: longitude ?? null } });
    const driver = await prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { name: true } });
    await notifier.staff("DRIVERS", {
      title: `Problème signalé${order ? ` : ${order.code}` : ""}`,
      body: `${driver.name} · ${ISSUE_KINDS[kind]}${note ? ` · ${note}` : ""}`,
      url: "/admin/dispatch",
      tag: `issue-${issue.id}`,
      alarm: true,
    });
    res.status(201).json({ id: issue.id });
  });

  // Point de livraison faux (src/wrongPoint.ts) : prix recalculé par la route jusqu'à la position du livreur, au vrai
  // lieu de livraison. Le problème est toujours signalé à l'équipe, avec l'ancien et le nouveau prix.
  router.post("/orders/:id/wrong-point", async (req, res) => {
    const parsed = pointInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const driverId: string = res.locals.driverId;
      const view = await ownOrder(req.params.id, driverId);
      if (view.driverId !== driverId) throw new HttpError(409, "La répartition a confié cette course à un autre livreur");
      const order = await prisma.order.findUniqueOrThrow({ where: { id: view.id }, include: { restaurant: { select: { latitude: true, longitude: true } } } });
      const from =
        order.type === "FOOD"
          ? order.restaurant && order.restaurant.latitude !== null && order.restaurant.longitude !== null
            ? { latitude: order.restaurant.latitude, longitude: order.restaurant.longitude }
            : null
          : order.pickupLatitude !== null && order.pickupLongitude !== null
            ? { latitude: order.pickupLatitude, longitude: order.pickupLongitude }
            : null;
      if (!from) throw new HttpError(409, "Position du retrait inconnue : appelez la répartition");
      const here = parsed.data;
      const [km, settings] = await Promise.all([roadKm(from, here), getSettings(prisma)]);
      const newFee = order.type === "FOOD" ? foodDeliveryFee(settings, km) : parcelDeliveryFee(settings, km);
      // Le point doit être là où le serveur a vu le livreur en dernier (moins de 5 min, moins de 300 m).
      const me = await prisma.driver.findUnique({ where: { id: driverId }, select: { lastLatitude: true, lastLongitude: true, lastLocationAt: true } });
      const misplaced = positionProblem(here, me);
      const result: WrongPointResult = misplaced ? { applied: false, reason: misplaced } : wrongPointPrice(order, newFee);
      if (result.applied) {
        const { count } = await prisma.order.updateMany({
          where: { id: order.id, status: "PICKED_UP", deliveryFee: order.deliveryFee },
          data: { deliveryFee: result.deliveryFee, total: result.total, distanceKm: km, latitude: here.latitude, longitude: here.longitude },
        });
        if (!count) throw new HttpError(409, "La commande vient de changer : rechargez la course");
      }
      const note = `${km} km par la route. Livraison ${formatFcfa(order.deliveryFee)} → ${formatFcfa(newFee)}${result.applied ? `, à encaisser ${formatFcfa(result.total)}` : ` (non appliqué : ${result.reason})`}`;
      const issue = await prisma.driverIssue.create({ data: { driverId, orderId: order.id, kind: "WRONG_POINT", note, latitude: here.latitude, longitude: here.longitude } });
      const driver = await prisma.driver.findUniqueOrThrow({ where: { id: driverId }, select: { name: true } });
      // Prix non appliqué : l'équipe décide, alerte sonore.
      await notifier.staff("DRIVERS", { title: `Point de livraison faux : ${order.code}`, body: `${driver.name} · ${note}`, url: "/admin/dispatch", tag: `issue-${issue.id}`, alarm: !result.applied });
      const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: orderSelect });
      res.json({ ...withCash(after, await employmentOf(prisma, driverId)), repriced: result.applied ? { deliveryFee: result.deliveryFee, total: result.total, diff: result.diff } : null, message: result.applied ? null : result.reason });
    } catch (e) {
      sendError(res, e);
    }
  });

  // Espèces encaissées et pas encore remises à Zedeka : même calcul que l'écran Finances de l'admin (espèces reçues,
  // moins ce que le livreur indépendant a payé aux restaurants sur place ; négatif : Zedeka lui doit l'avance).
  router.get("/cash", async (_req, res) => {
    send(res, await account.cash(res.locals.driverId as string));
  });

  router.get("/earnings", async (_req, res) => {
    send(res, await account.earnings(res.locals.driverId as string));
  });

  // Accueil du livreur : note, compteurs du jour (courses, gains, espèces en main) et courses terminées aujourd'hui.
  router.get("/today", async (_req, res) => {
    send(res, await account.today(res.locals.driverId as string));
  });

  router.get("/history", async (_req, res) => {
    send(res, await account.history(res.locals.driverId as string));
  });

  return router;
}

function sendError(res: import("express").Response, e: unknown) {
  if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
  else throw e;
}

// Début de la journée à Lomé (UTC, sans heure d'été).
function startOfLomeDay(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
