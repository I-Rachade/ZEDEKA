import { createHash } from "node:crypto";
import { isLowMenuStock, MANUAL_KINDS, noteStockEdit, recordManualMove, updateMenuItem } from "../menuStock.js";
import { mountDirectCallRoutes, teamCallLog } from "../directCall.js";
import { teamVoiceRouter } from "../teamVoice.js";
import type { CallConfig } from "../voiceCall.js";
import { Router, type Response } from "express";
import type { OrderStatus, Prisma, PrismaClient } from "@prisma/client";
import { distanceKm, foodDeliveryFee, zoneForPoint } from "../delivery.js";
import { foodRoadKm } from "../roadDistance.js";
import { DISPATCH_ROUTES, favoriteDispatch } from "../favorites.js";
import { mountFavoriteRoutes } from "./favoriteRoutes.js";
import { normalizePhone, payoutPhoneInput, phoneTail } from "../customer.js";
import { formatFcfa } from "../pricing.js";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { interestsOf, noteInterest, toolInput } from "../toolInterest.js";
import { versionHandler } from "../appVersion.js";
import { menuOrderInput, saveMenuOrder } from "../menuOrder.js";
import { directStats } from "../directOrders.js";
import { cashClosingRouter } from "../cashClosing.js";
import { shopExpensesRouter } from "../shopExpenses.js";
import { bearer, type HeadersOnly, issueToken, readToken, renewToken, sessionEndsAt, tokenIssuedAt } from "../auth.js";
import { availability, openingHoursInput, parseHours } from "../openingHours.js";
import { markSeen } from "../restaurantReach.js";
import { restaurantPromoCost } from "./adminFinance.js";
import { afterCancelled, canRestaurantMove, owedSubtotal, SETTLED_BY_STATEMENT, STATUSES, statusUpdate, stepView } from "../orderFlow.js";
import { startOfDayUtc } from "../stats.js";
import { tablesRouter } from "../tables.js";
import { kioskPanelRouter } from "../kiosk.js";
import { counterRouter } from "../counter.js";
import { createIngredient, isLowIngredient, kitchenReport, MOVE_KINDS, recipeCosts, recordIngredientMove, setRecipe, UNITS } from "../kitchenStock.js";
import { requireModule } from "../modules.js";
import { liveSaleRouter, type LiveInvite, type LiveReaderFactory } from "../liveSale.js";
import type { LiveAnalyzer } from "../liveIntent.js";
import { reservationsRouter } from "../reservations.js";
import { feedbackPanelRouter } from "../feedback.js";
import { watchPanelRouter } from "../watches.js";
import { activeTableCalls, CALL_HELP_SCOPES, closeServeCalls, tableCallPanelRouter } from "../tableCalls.js";
import { alertLowDeposit, depositBalance, depositMovements } from "../deposit.js";
import { CLIENT_KEY_PATTERN, ClientKeyTakenError, createOrderOnceByKey, createOrderWithCode, getSettings, phone, webUrl, zedekaWhatsapp } from "../util.js";
import { addonInput, bannerInput, itemAddonsInput, MAX_BANNERS, menuItemInput, variantsInput } from "./adminCatalog.js";
import { listInclude, listWhere } from "./adminOrders.js";
import { HttpError, write } from "./adminWrite.js";
import type { Notifier } from "../notify.js";
import type { FileStore } from "../storage.js";
import { rawImage, storeMenuImage } from "./menuImages.js";
import { EDITABLE_STATUSES, planOrderEdit, scaledCommission } from "../partner.js";
import { markRefundDue } from "../payments/service.js";
import { notifyCustomer } from "../customerNotify.js";
import type { EmailSender } from "../email.js";
import { newPassword, partnerPrivateRoutes, partnerPublicRouter, type PartnerStore } from "./partnerAccount.js";
import { actorOf, mayManageMember, OWNER_SETTINGS_FIELDS, type RestaurantActor, restaurantRoleMay, waiterIdOf } from "../restaurantTeam.js";
import { firstError } from "../util.js";
import { checkPin, checkPinAttempt, hashPin, newPinInput, PIN_CLEAR, pinAlertSms, type PinTable, RESTAURANT_SECRETS, waitText } from "../pin.js";
import { menuRelations } from "../menuRelations.js";
import { restaurantReelsRouter } from "./reels.js";
import type { PaymentProvider } from "../payments/provider.js";
import { proWalletRouter, restaurantWalletAccess } from "./walletPro.js";
import { endLateCall } from "../alerts.js";

// Espace restaurant : chaque route ne voit que les données du restaurant connecté.

const settingsInput = z.object({
  temporarilyClosed: z.boolean(),
  openingHours: openingHoursInput,
  minOrderAmount: z.number().int().min(0).max(1_000_000),
  tableCallsEnabled: z.boolean(),
  // Demande sans réponse : collègues prévenus après callHelpMin minutes (null : pas de relance), puis le gérant après
  // callManagerMin (null : jamais) ; ZONE : collègues de la même zone d'abord.
  callHelpMin: z.number().int().min(1).max(10).nullable(),
  callManagerMin: z.number().int().min(2).max(15).nullable(),
  callHelpScope: z.enum(CALL_HELP_SCOPES),
  deliveryTimeMin: z.number().int().min(5).max(180),
  deliveryTimeMax: z.number().int().min(5).max(240),
  phone: z.string().trim().regex(/^\+?[0-9 ]{8,15}$/, "Numéro de téléphone invalide"),
  address: z.string().trim().min(2),
  logoUrl: webUrl.nullable(),
  // Numéro mobile money où Zedeka verse les relevés (réservé au gérant).
  payoutPhone: payoutPhoneInput,
  // Mentions légales imprimées sur les tickets (réservées au gérant) ; vides : rien n'est imprimé.
  legalName: z.string().trim().max(120).nullable().transform((v) => v || null),
  nif: z.string().trim().max(30).nullable().transform((v) => v || null),
  rccm: z.string().trim().max(40).nullable().transform((v) => v || null),
});

const actionInput = z.object({
  status: z.enum(["CONFIRMED", "PREPARING", "READY", "DELIVERED", "CANCELLED"]),
  prepMinutes: z.number().int().min(1).max(240),
  reason: z.string().trim().min(3).max(300),
  // Commande de la borne réglée « en cuisine après paiement » : le client vient de payer au comptoir.
  collected: z.boolean(),
});

const me = (res: Response) => String(res.locals.restaurantId);
// Commande de la borne chez un restaurant réglé « en cuisine après paiement » : à encaisser avant d'être acceptée.
// Lu sur le restaurant (la table Order est déjà à 100 colonnes, la limite de D1).
const payBeforeKitchen = (o: { kioskNumber?: number | null }, kioskPayFirst: boolean | null | undefined) => !!kioskPayFirst && o.kioskNumber != null;
async function kioskPayFirstOf(prisma: PrismaClient, restaurantId: string) {
  const r = await prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { kioskPayFirst: true } });
  return !!r?.kioskPayFirst;
}

// Commande vue par le restaurant : étape par étape, sans la part Zedeka du livreur ni le détail des encaissements.
const forRestaurant = <T extends Parameters<typeof stepView>[0] & { driverEarning?: number; cashCollectionId?: string | null }>({ driverEarning: _d, cashCollectionId: _c, ...o }: T) => stepView(o);

// Livreur vu par le restaurant : plaque et, d'après sa dernière position (moins de 10 min), minutes avant
// d'arriver (environ 3,4 min par km en ville) ou « au restaurant » à moins de 150 m.
const panelInclude = {
  ...listInclude,
  driver: { select: { id: true, name: true, phone: true, plate: true, lastLatitude: true, lastLongitude: true, lastLocationAt: true } },
} satisfies Prisma.OrderInclude;
type PanelDriver = { id: string; name: string; phone: string; plate: string | null; lastLatitude: number | null; lastLongitude: number | null; lastLocationAt: Date | null };
function driverView(d: PanelDriver | null | undefined, at: { latitude: number | null; longitude: number | null } | null, now = Date.now()) {
  if (!d) return null;
  const { lastLatitude, lastLongitude, lastLocationAt, ...rest } = d;
  const place = at?.latitude != null && at.longitude != null ? { latitude: at.latitude, longitude: at.longitude } : null;
  const fresh = place && lastLatitude != null && lastLongitude != null && lastLocationAt && now - lastLocationAt.getTime() < 10 * 60_000;
  const km = fresh ? distanceKm(place, { latitude: lastLatitude, longitude: lastLongitude }) : null;
  return { ...rest, atRestaurant: km != null && km < 0.15, etaMin: km == null ? null : Math.max(1, Math.round(km * 3.4)) };
}

// Livraison enregistrée par le restaurant (client venu hors de l'appli).
export const deliveryInput = z
  .object({
    customerName: z.string().trim().min(2, "Nom du client : 2 caractères minimum").max(80),
    customerPhone: phone,
    address: z.string().trim().min(3, "Adresse du client requise").max(300),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    // Prix des plats à encaisser chez le client (0 : déjà payé au restaurant).
    amount: z.number().int().min(0).max(5_000_000),
    note: z.string().trim().max(300).optional(),
    route: z.enum(DISPATCH_ROUTES),
    // Anti-doublon : même clé pour tous les essais d'un envoi (appui deux fois en 3G, réponse perdue).
    clientKey: z.string().regex(CLIENT_KEY_PATTERN).optional(),
  })
  .refine((p) => (p.latitude === undefined) === (p.longitude === undefined), { message: "Position du client incomplète" });

const editInput = z.object({
  reason: z.string().trim().min(3, "Indiquez la raison (ex. plus de poulet)").max(200),
  changes: z
    .array(z.object({ itemId: z.string().min(1), quantity: z.number().int().min(0), replacementId: z.string().min(1).optional() }))
    .min(1)
    .max(30),
});

type Config = { calls?: CallConfig; secret: string; notifier: Notifier; payments?: PaymentProvider | null; devCodes: boolean; files?: FileStore; frontendOrigin?: string; email?: EmailSender; zedekaWhatsapp?: string; liveInvite?: LiveInvite | null; liveReader?: LiveReaderFactory | null; liveAnalyzer?: LiveAnalyzer | null };

// Étapes du restaurant annoncées à l'équipe (refus et commande prête : alarme pour la répartition).
const RESTAURANT_STEP: Partial<Record<string, { title: string; alarm: boolean }>> = {
  CONFIRMED: { title: "Acceptée par le restaurant", alarm: false },
  PREPARING: { title: "En préparation", alarm: false },
  READY: { title: "Prête à récupérer", alarm: true },
  CANCELLED: { title: "Refusée par le restaurant", alarm: true },
};

// Commandes encore au restaurant (compteurs du menu, tableau « En direct »).
export const ACTIVE_STATUSES = ["PENDING", "CONFIRMED", "PREPARING", "READY"] as const;

// Empreinte des commandes en cours : change dès qu'une commande arrive, change d'étape, est payée, reçoit un livreur,
// est modifiée ou qu'un message part au livreur. Même empreinte : rien à relire.
export function pulseVersion(
  rows: { id: string; status: string; paymentStatus: string; driverId: string | null; total: number; restaurantMessageAt: Date | null }[],
): string {
  const text = rows.map((o) => [o.id, o.status, o.paymentStatus, o.driverId ?? "", o.total, o.restaurantMessageAt?.getTime() ?? ""].join(":")).join("|");
  return createHash("sha256").update(text).digest("base64url").slice(0, 16);
}

// Messages courts envoyés au livreur depuis la caisse ou la fiche de commande.
export const DRIVER_MESSAGES = {
  READY_SOON: "La commande sera prête dans quelques minutes.",
  READY: "La commande est prête, vous pouvez venir la chercher.",
  WAITING: "Nous vous attendons au comptoir.",
} as const;

// « Prête » sur une livraison avec un livreur déjà affecté : il est prévenu dans le même geste.
export function shouldTellDriverReady(o: { driverId: string | null; fulfillment: string; tableNumber: number | null }) {
  return !!o.driverId && o.fulfillment === "DELIVERY" && o.tableNumber == null;
}

type Query = Record<string, unknown>;
type Reply = { status: number; body: unknown; headers?: Record<string, string> };
const ok = (body: unknown): Reply => ({ status: 200, body });
const reply = (status: number, body: unknown): Reply => ({ status, body });
const send = (res: Response, r: Reply) => {
  if (r.headers) res.set(r.headers);
  res.status(r.status).json(r.body);
};
export type PanelSession = { restaurantId: string; actor: RestaurantActor; waiterId: string | null };
const session = (res: Response): PanelSession => ({ restaurantId: me(res), actor: actorOf(res), waiterId: waiterIdOf(res) });

// Tables d'un serveur : celles qui lui sont attribuées, et celles de ses zones sans serveur à elles.
const waiterTables = (prisma: PrismaClient, waiterId: string, restaurantId: string) =>
  prisma.restaurantTable.findMany({
    where: { restaurantId, OR: [{ waiterId }, { waiterId: null, zone: { waiterId } }] },
    orderBy: { number: "asc" },
    select: { id: true, number: true, zone: { select: { name: true } } },
  });

// Espace restaurant (/api/restaurant/…) : contrôle commun des routes connectées et lectures, servis par Express
// (restaurantPanelRouter) et par Hono (src/front.ts) avec le même code.
export function restaurantPanelReads(prisma: PrismaClient, config: { secret: string }) {
  return {
    // Jeton de restaurant ; gérant : session non fermée (« se déconnecter partout », mot de passe changé) ; membre :
    // compte actif du même restaurant, session valable ; puis droits du rôle sur cette route (path : chemin sous
    // /api/restaurant). Écran resté ouvert : la session se prolonge toute seule (X-Session-Token) et l'heure de fin des
    // prolongations (7 jours gérant, 30 jours équipe) part avec chaque réponse (X-Session-Ends) : l'écran prévient dans
    // les dernières 24 h, au lieu d'être coupé en plein service.
    async gate(req: HeadersOnly & { method: string; path: string }): Promise<(PanelSession & { headers: Record<string, string> }) | Reply> {
      const token = bearer(req);
      const claims = readToken(token, config.secret);
      if (claims?.r !== "restaurant") return reply(401, { error: "Connexion requise" });
      const restaurantId = claims.s;
      const memberId = claims.m ?? null;
      const issued = tokenIssuedAt(req, config.secret) ?? 0;
      let actor: RestaurantActor;
      if (!memberId) {
        const account = await prisma.restaurant.findUnique({ where: { id: restaurantId } });
        if (!account || (account.sessionsValidFrom && issued < account.sessionsValidFrom.getTime())) return reply(401, { error: "Session expirée, reconnectez-vous" });
        actor = { role: "OWNER", memberId: null, name: "Gérant" };
      } else {
        const m = await prisma.restaurantStaff.findUnique({ where: { id: memberId } });
        if (!m || !m.active || m.restaurantId !== restaurantId || (m.sessionsValidFrom && issued < m.sessionsValidFrom.getTime())) return reply(401, { error: "Session expirée, reconnectez-vous" });
        actor = { role: m.role, memberId: m.id, name: m.name };
      }
      if (!restaurantRoleMay(actor.role, req.method, req.path)) return reply(403, { error: "Accès réservé au gérant ou à la manageuse" });
      const headers: Record<string, string> = {};
      const fresh = renewToken(token, config.secret);
      if (fresh) headers["X-Session-Token"] = fresh;
      const ends = sessionEndsAt(token, config.secret);
      if (ends) headers["X-Session-Ends"] = String(ends);
      return { restaurantId, actor, waiterId: actor.role === "WAITER" ? actor.memberId : null, headers };
    },

    // GET /api/restaurant/me
    async me({ restaurantId, actor, waiterId }: PanelSession): Promise<Reply> {
      const row = await prisma.restaurant.findUnique({
        where: { id: restaurantId },
        omit: { ...RESTAURANT_SECRETS, pinHash: false },
        include: { zone: { select: { name: true } } },
      });
      if (!row) {
        return reply(401, { error: "Connexion requise" });
      }
      const { pinHash, ...r } = row;
      const hasPin = !!pinHash;
      const member = actor.memberId ? await prisma.restaurantStaff.findUnique({ where: { id: actor.memberId }, select: { email: true } }) : null;
      // La caissière ne voit ni les conditions commerciales ni l'e-mail du gérant.
      const { commissionRate, subscriptionFee, ownerEmail, payoutPhone, ...rest } = r;
      const terms = actor.role === "CASHIER" ? {} : { commissionRate, subscriptionFee, ownerEmail, payoutPhone };
      // Le PIN est celui du gérant : seul lui sait s'il en a un.
      const pin = actor.role === "OWNER" ? { hasPin } : {};
      return ok({ ...rest, ...terms, ...pin, openingHours: parseHours(r.openingHours), availability: availability(r), account: { role: actor.role, name: actor.name, email: member?.email ?? ownerEmail } });
    },

    // GET /api/restaurant/banners
    async banners({ restaurantId, actor, waiterId }: PanelSession): Promise<Reply> {
      return ok(await prisma.restaurantBanner.findMany({ where: { restaurantId: restaurantId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }));
    },

    // GET /api/restaurant/dashboard
    async dashboard({ restaurantId, actor, waiterId }: PanelSession): Promise<Reply> {
      const today = startOfDayUtc(new Date());
      const weekStart = new Date(today.getTime() - 6 * 86_400_000);
      const [byStatus, week] = await Promise.all([
        prisma.order.groupBy({
          by: ["status"],
          _count: { _all: true },
          where: { restaurantId: restaurantId, OR: [{ createdAt: { gte: today } }, { status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] } }] },
        }),
        prisma.order.findMany({
          where: { restaurantId: restaurantId, createdAt: { gte: weekStart }, status: { not: "CANCELLED" } },
          select: { subtotal: true, commission: true, createdAt: true, discount: true, promoPayer: true, fulfillment: true, paymentMethod: true },
        }),
      ]);
      const sum = (rows: typeof week) => rows.reduce((s, o) => s + o.subtotal - o.commission - restaurantPromoCost(o), 0);
      const todayRows = week.filter((o) => o.createdAt >= today);
      // Tableau de bord (planche 9) : ventes par jour, préparation moyenne, note, plats les plus vendus (30 jours)
      // et coût des codes promo payés par le restaurant (30 jours).
      const monthStart = new Date(today.getTime() - 29 * 86_400_000);
      const [prepRows, rating, top, promos] = await Promise.all([
        prisma.order.findMany({
          where: { restaurantId: restaurantId, readyAt: { gte: weekStart }, confirmedAt: { not: null } },
          select: { confirmedAt: true, readyAt: true },
        }),
        prisma.order.aggregate({ where: { restaurantId: restaurantId, restaurantRating: { not: null } }, _avg: { restaurantRating: true }, _count: { restaurantRating: true } }),
        prisma.orderItem.groupBy({
          by: ["name"],
          where: { order: { restaurantId: restaurantId, createdAt: { gte: monthStart }, status: { not: "CANCELLED" } } },
          _sum: { quantity: true },
          orderBy: { _sum: { quantity: "desc" } },
          take: 3,
        }),
        prisma.order.groupBy({
          by: ["promoCode"],
          where: { restaurantId: restaurantId, createdAt: { gte: monthStart }, promoPayer: "RESTAURANT", promoCode: { not: null }, status: { not: "CANCELLED" } },
          _count: { _all: true },
          _sum: { discount: true },
        }),
      ]);
      const prep = prepRows.map((o) => (o.readyAt!.getTime() - o.confirmedAt!.getTime()) / 60_000).filter((m) => m > 0 && m < 240);
      const days = Array.from({ length: 7 }, (_, i) => {
        const start = new Date(weekStart.getTime() + i * 86_400_000);
        const end = new Date(start.getTime() + 86_400_000);
        return { date: start.toISOString().slice(0, 10), sales: week.filter((o) => o.createdAt >= start && o.createdAt < end).reduce((s, o) => s + o.subtotal, 0) };
      });
      return ok({
        byStatus: Object.fromEntries(STATUSES.map((s) => [s, byStatus.find((g) => g.status === s)?._count._all ?? 0])),
        today: { orders: todayRows.length, sales: todayRows.reduce((s, o) => s + o.subtotal, 0), net: sum(todayRows) },
        week: { orders: week.length, sales: week.reduce((s, o) => s + o.subtotal, 0), net: sum(week) },
        days,
        prepMinutes: prep.length ? Math.round(prep.reduce((a, b) => a + b, 0) / prep.length) : null,
        rating: { average: rating._avg.restaurantRating != null ? Math.round(rating._avg.restaurantRating * 10) / 10 : null, count: rating._count.restaurantRating },
        topItems: top.map((t) => ({ name: t.name, quantity: t._sum.quantity ?? 0 })),
        promos: promos.map((p) => ({ code: p.promoCode, uses: p._count._all, cost: p._sum.discount ?? 0 })),
      });
    },

    // GET /api/restaurant/orders
    async orders({ restaurantId, actor, waiterId }: PanelSession, query: Query): Promise<Reply> {
      const where: Prisma.OrderWhereInput = { ...listWhere(query), restaurantId: restaurantId };
      // Tableau « En direct » : toutes les commandes encore au restaurant.
      if (query.active === "1") where.status = { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] };
      // Onglet « Terminées » de la liste : parties du restaurant (en route) ou livrées.
      if (query.done === "1") where.status = { in: ["PICKED_UP", "DELIVERED"] };
      const [orders, place] = await Promise.all([
        prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, take: 200, include: panelInclude }),
        prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { latitude: true, longitude: true, kioskPayFirst: true } }),
      ]);
      // Comme pour le détail : ni la part du livreur ni le détail des encaissements.
      return ok(orders.map((o) => ({ ...forRestaurant(o), payBeforeKitchen: payBeforeKitchen(o, place?.kioskPayFirst), driver: o.status === "PENDING" ? null : driverView(o.driver, place) })));
    },

    // GET /api/restaurant/my-tables
    async myTables({ restaurantId, actor, waiterId }: PanelSession): Promise<Reply> {
      const waiter = waiterId ?? actor.memberId;
      const tables = waiter ? await waiterTables(prisma, waiter, restaurantId) : [];
      const [calls, orders] = await Promise.all([
        activeTableCalls(prisma, restaurantId, Date.now(), waiterId),
        tables.length
          ? prisma.order.findMany({
              where: { restaurantId: restaurantId, status: { in: ["CONFIRMED", "PREPARING", "READY"] }, tableNumber: { in: tables.map((t) => t.number) } },
              orderBy: { createdAt: "asc" },
              select: { id: true, code: true, status: true, tableNumber: true, createdAt: true, items: { select: { name: true, variantName: true, quantity: true } } },
            })
          : [],
      ]);
      return ok({ tables: tables.map((t) => ({ id: t.id, number: t.number, zone: t.zone?.name ?? null })), calls, orders });
    },

    // GET /api/restaurant/pulse
    async pulse({ restaurantId, actor, waiterId }: PanelSession): Promise<Reply> {
      const now = Date.now();
      // Écran ouvert : le commerce est joignable (heure notée au plus une fois par minute ; une erreur n'empêche pas le pouls).
      const seen = markSeen(prisma, restaurantId, new Date(now)).catch(() => {});
      const waiter = waiterId;
      // Serveur : seulement les commandes de ses tables, et jamais la sonnerie des nouvelles commandes (pending vide).
      const mine = waiter ? { tableNumber: { in: (await waiterTables(prisma, waiter, restaurantId)).map((t) => t.number) } } : {};
      const [active, calls] = await Promise.all([
        prisma.order.findMany({
          where: { restaurantId: restaurantId, status: { in: [...ACTIVE_STATUSES] }, ...mine },
          orderBy: { id: "asc" },
          select: { id: true, status: true, paymentStatus: true, driverId: true, total: true, restaurantMessageAt: true },
        }),
        activeTableCalls(prisma, restaurantId, now, waiter),
        seen,
      ]);
      const counts = Object.fromEntries(ACTIVE_STATUSES.map((s) => [s, active.filter((o) => o.status === s).length]));
      // Identifiants des commandes en attente : l'écran sonne tant qu'une d'elles n'a pas été ouverte (compter ne suffit
      // pas : une commande acceptée et une nouvelle dans les mêmes 5 s laissaient le compte inchangé, sans sonnerie).
      const pending = waiter ? [] : active.filter((o) => o.status === "PENDING").map((o) => o.id);
      return ok({ counts, pending, version: pulseVersion(active), calls });
    },

    // GET /api/restaurant/orders/counts
    async orderCounts({ restaurantId, actor, waiterId }: PanelSession, query: Query): Promise<Reply> {
      const { status: _ignored, ...rest } = query;
      const groups = await prisma.order.groupBy({
        by: ["status"],
        _count: { _all: true },
        where: { ...listWhere(rest), restaurantId: restaurantId },
      });
      const counts = Object.fromEntries(STATUSES.map((s) => [s, groups.find((g) => g.status === s)?._count._all ?? 0]));
      return ok({ ...counts, ALL: groups.reduce((sum, g) => sum + g._count._all, 0) });
    },

    // GET /api/restaurant/interests
    async interests({ restaurantId, actor, waiterId }: PanelSession): Promise<Reply> {
      return ok({ tools: await interestsOf(prisma, "RESTAURANT", restaurantId) });
    },
  };
}

export function restaurantPanelRouter(prisma: PrismaClient, config: Config) {
  const router = Router();
  const store: PartnerStore = {
    byId: (id) => prisma.restaurant.findUnique({ where: { id } }),
    byEmail: (email) => prisma.restaurant.findUnique({ where: { ownerEmail: email } }),
    update: (id, data) => prisma.restaurant.update({ where: { id }, data }),
  };
  // Serveur connecté : ses appareils sont abonnés à part (« restaurant-waiter », son identifiant) et ne sonnent que pour
  // les appels de ses tables, pas pour les nouvelles commandes.
  const push = {
    role: (res: Response) => (waiterIdOf(res) ? "restaurant-waiter" : "restaurant"),
    subject: (res: Response) => waiterIdOf(res) ?? me(res),
    // Gérant, manageuse, caissière : leur compte, pour que l'appel d'un collègue ne sonne que chez eux.
    member: (res: Response) => (waiterIdOf(res) ? null : (actorOf(res)?.memberId ?? "owner")),
  };
  const panel = restaurantPanelReads(prisma, { secret: config.secret });
  const deps = { prisma, role: "restaurant" as const, secret: config.secret, notifier: config.notifier, devCodes: config.devCodes, email: config.email, store, subject: me, push };

  router.post("/login", async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const restaurant = email ? await prisma.restaurant.findUnique({ where: { ownerEmail: email } }) : null;
    const ok = restaurant?.ownerPasswordHash ? await bcrypt.compare(password, restaurant.ownerPasswordHash) : false;
    if (restaurant && ok && config.secret) {
      res.json({ token: issueToken(config.secret, Date.now(), "restaurant", restaurant.id), name: restaurant.name, role: "OWNER" });
      return;
    }
    // Sinon, un membre de l'équipe (caissière, manageuse) avec son propre e-mail.
    const member = email && !restaurant ? await prisma.restaurantStaff.findUnique({ where: { email }, include: { restaurant: { select: { name: true } } } }) : null;
    const memberOk = member?.active ? await bcrypt.compare(password, member.passwordHash) : false;
    if (!member || !memberOk || !config.secret) {
      res.status(401).json({ error: "E-mail ou mot de passe incorrect" });
      return;
    }
    await prisma.restaurantStaff.update({ where: { id: member.id }, data: { lastLoginAt: new Date() } });
    res.json({ token: issueToken(config.secret, Date.now(), "restaurant", member.restaurantId, undefined, member.id), name: member.restaurant.name, role: member.role, memberName: member.name });
  });

  // Le gérant peut aussi se connecter avec le numéro du commerce et son code PIN (donné par l'équipe ou choisi
  // dans « Mon compte »). Même réponse pour un numéro inconnu ou un PIN faux ; 5 essais faux puis blocage croissant
  // (15 min, 1 h, 24 h, puis jusqu'au déblocage par l'équipe ou un nouveau PIN choisi après connexion par e-mail).
  router.post("/pin/login", async (req, res) => {
    const parsed = z.object({ phone: z.string().max(30), pin: z.string().regex(/^\d{4}$/, "Le code PIN a 4 chiffres") }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const wrong = "Numéro ou code PIN incorrect";
    const phone = normalizePhone(parsed.data.phone);
    if (!phone || !config.secret) {
      res.status(401).json({ error: wrong });
      return;
    }
    // Le numéro du commerce est enregistré tel que saisi : on compare les 8 derniers chiffres.
    const tail = phoneTail(phone);
    const candidates = (
      await prisma.restaurant.findMany({ where: { deletedAt: null, pinHash: { not: null }, phone: { contains: tail.slice(-4) } }, select: { id: true, name: true, phone: true, pinHash: true, pinAttempts: true, pinLockedUntil: true, pinFailTotal: true } })
    ).filter((r) => r.phone.replace(/\D/g, "").endsWith(tail));
    let lockedFor = 0;
    let untilUnlock = false;
    for (const r of candidates) {
      const pinHash = r.pinHash;
      const checked = await checkPinAttempt(prisma.restaurant as unknown as PinTable, r.id, r, async () => !!pinHash && (await checkPin(parsed.data.pin, pinHash)), (n) =>
        config.notifier.sms(r.phone, pinAlertSms(n)),
      );
      if (checked.ok) {
        res.json({ token: issueToken(config.secret, Date.now(), "restaurant", r.id), name: r.name, role: "OWNER" });
        return;
      }
      if (checked.locked) {
        if (checked.untilCode) untilUnlock = true;
        else lockedFor = Math.max(lockedFor, checked.minutes);
      }
    }
    if (untilUnlock && !lockedFor) {
      res.status(429).json({ error: "Code PIN bloqué après trop d'essais. Connectez-vous avec l'e-mail et le mot de passe pour en choisir un nouveau, ou appelez Zedeka.", locked: true });
      return;
    }
    if (lockedFor) {
      res.status(429).json({ error: `Trop d'essais. Réessayez dans ${waitText(lockedFor)}, ou connectez-vous avec l'e-mail et le mot de passe.` });
      return;
    }
    res.status(401).json({ error: wrong });
  });

  router.use(partnerPublicRouter(deps));
  // Contrôle commun des routes connectées (restaurantPanelReads().gate) : jeton, session du gérant ou du membre, droits
  // du rôle, prolongation de la session.
  router.use(async (req, res, next) => {
    const gate = await panel.gate({ headers: req.headers, method: req.method, path: req.path });
    if ("status" in gate) return void send(res, gate);
    res.locals.restaurantId = gate.restaurantId;
    res.locals.restaurantMemberId = gate.actor.memberId;
    res.locals.restaurantActor = gate.actor;
    res.set(gate.headers);
    next();
  });
  // Solde du commerce et bouton « Retirer » (PORTEFEUILLE.md §8, §10) : gérant seulement.
  router.use(proWalletRouter(prisma, { notifier: config.notifier, provider: config.payments ?? null }, restaurantWalletAccess(prisma)));

  // Mot de passe et sessions d'un membre de l'équipe : les siens, jamais ceux du gérant.
  router.post("/password", async (req, res, next) => {
    const actor = actorOf(res);
    if (!actor.memberId) return next();
    const parsed = z.object({ current: z.string().min(1, "Mot de passe actuel requis"), password: newPassword }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const m = await prisma.restaurantStaff.findUniqueOrThrow({ where: { id: actor.memberId } });
    if (!(await bcrypt.compare(parsed.data.current, m.passwordHash))) {
      res.status(400).json({ error: "Mot de passe actuel incorrect" });
      return;
    }
    const now = new Date();
    await prisma.restaurantStaff.update({ where: { id: m.id }, data: { passwordHash: await bcrypt.hash(parsed.data.password, 10), sessionsValidFrom: now } });
    res.json({ token: issueToken(config.secret, now.getTime(), "restaurant", me(res), undefined, m.id) });
  });
  router.post("/sessions/logout-all", async (_req, res, next) => {
    const actor = actorOf(res);
    if (!actor.memberId) return next();
    await prisma.restaurantStaff.update({ where: { id: actor.memberId }, data: { sessionsValidFrom: new Date() } });
    res.status(204).end();
  });

  partnerPrivateRoutes(router, deps, "/restaurant");

  // Vérifie qu'un plat, un supplément ou une commande appartient bien au restaurant connecté.
  const own = async (kind: "menuItem" | "addon" | "order", id: string, res: Response) => {
    const row =
      kind === "menuItem"
        ? await prisma.menuItem.findUnique({ where: { id }, select: { restaurantId: true } })
        : kind === "addon"
          ? await prisma.addon.findUnique({ where: { id }, select: { restaurantId: true } })
          : await prisma.order.findUnique({ where: { id }, select: { restaurantId: true } });
    if (!row || row.restaurantId !== me(res)) throw new HttpError(404, "Introuvable");
  };

  // Version de l'appli Android à l'ouverture (écrans de mise à jour validés le 28/12) : au nom du restaurant.
  router.post(
    "/app-version",
    versionHandler(prisma, "RESTAURANT", async (res) => {
      const r = await prisma.restaurant.findUnique({ where: { id: me(res) }, select: { id: true, name: true, phone: true } });
      return r ? { id: r.id, name: r.name, phone: r.phone } : null;
    }),
  );

  // « Ça m'intéresse » : outils pas encore ouverts que le restaurant attend (page Bientôt).
  router.get("/interests", async (_req, res) => {
    send(res, await panel.interests(session(res)));
  });
  router.post("/interests", async (req, res) => {
    const parsed = toolInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Outil inconnu" });
    const r = await prisma.restaurant.findUnique({ where: { id: me(res) }, select: { id: true, name: true, phone: true } });
    if (!r) return void res.status(404).json({ error: "Introuvable" });
    res.json({ tools: await noteInterest(prisma, { type: "RESTAURANT", id: r.id, name: r.name, phone: r.phone }, parsed.data.tool) });
  });

  // Appels directs (src/directCall.ts) : l'équipe Zedeka appelle le commerce (tous ses comptes sonnent) et le commerce
  // appelle l'équipe. Le gérant répond sous « owner », un membre sous son id.
  // Entre équipiers (30/12/2026) : chacun appelle de sa propre ligne (« staff:<id> », le gérant « owner:<restaurant> ») ;
  // une caissière écoute aussi « la caisse » (desk), ligne partagée de toutes les caissières.
  const commerceLine = (res: Response) => ({ party: { kind: "RESTAURANT" as const, id: me(res) }, user: actorOf(res).memberId ?? "owner" });
  mountDirectCallRoutes(router, prisma, config.notifier, config.calls ?? {}, commerceLine, {
    viewersOf: (res) => {
      const a = actorOf(res);
      const user = a.memberId ?? "owner";
      const own = a.memberId ? { party: { kind: "STAFF" as const, id: a.memberId }, user } : { party: { kind: "OWNER" as const, id: me(res) }, user };
      const desk = a.role === "CASHIER" ? [{ party: { kind: "DESK" as const, id: me(res) }, user }] : [];
      return [own, ...desk, commerceLine(res)];
    },
  });
  // Talkie entre équipiers (src/teamVoice.ts) : messages vocaux courts et messages rapides, aussi depuis les montres.
  router.use(
    "/talkie",
    teamVoiceRouter(
      prisma,
      config.notifier,
      (res) => {
        const a = actorOf(res);
        return { restaurantId: me(res), key: a.memberId ? `staff:${a.memberId}` : "owner", name: a.memberId ? a.name : "Gérant", role: a.role };
      },
      { publish: config.calls?.publish },
    ),
  );
  router.get("/team-calls/log", async (_req, res) => {
    if (!["OWNER", "MANAGER"].includes(actorOf(res).role)) return void res.status(403).json({ error: "Accès réservé au gérant ou à la manageuse" });
    res.json(await teamCallLog(prisma, me(res)));
  });
  router.get("/me", async (_req, res) => {
    send(res, await panel.me(session(res)));
  });

  // Code PIN du gérant : le choisir ou le changer, avec le mot de passe ou l'ancien PIN. Réservé au gérant.
  router.put("/pin", async (req, res) => {
    if (actorOf(res).role !== "OWNER") {
      res.status(403).json({ error: "Seul le gérant choisit son code PIN" });
      return;
    }
    const parsed = z.object({ pin: newPinInput, current: z.string().min(1, "Mot de passe ou code PIN actuel requis") }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const r = await prisma.restaurant.findUniqueOrThrow({ where: { id: me(res) }, select: { ownerPasswordHash: true, pinHash: true } });
    const { current } = parsed.data;
    const ok = (r.pinHash && /^\d{4}$/.test(current) && (await checkPin(current, r.pinHash))) || (r.ownerPasswordHash && (await bcrypt.compare(current, r.ownerPasswordHash)));
    if (!ok) {
      res.status(400).json({ error: "Mot de passe ou code PIN actuel incorrect" });
      return;
    }
    await prisma.restaurant.update({ where: { id: me(res) }, data: { pinHash: await hashPin(parsed.data.pin), ...PIN_CLEAR } });
    res.json({ hasPin: true });
  });

  // --- Bannières (boutique) : en haut de la page du commerce, 8 au plus ---

  router.get("/banners", async (_req, res) => {
    send(res, await panel.banners(session(res)));
  });
  const ownItem = async (menuItemId: string | null | undefined, res: Response) => {
    if (menuItemId && !(await prisma.menuItem.findFirst({ where: { id: menuItemId, restaurantId: me(res) }, select: { id: true } }))) {
      throw new HttpError(400, "Cet article n'est pas sur votre carte");
    }
  };
  router.post(
    "/banners",
    write(bannerInput, async (data, _id, res) => {
      const count = await prisma.restaurantBanner.count({ where: { restaurantId: me(res) } });
      if (count >= MAX_BANNERS) throw new HttpError(400, `${MAX_BANNERS} bannières au maximum`);
      await ownItem(data.menuItemId, res);
      return prisma.restaurantBanner.create({ data: { ...data, restaurantId: me(res), position: count } });
    }),
  );
  router.patch(
    "/banners/:id",
    write(
      bannerInput.extend({ position: z.number().int().min(0).max(100) }),
      async (data, id, res) => {
        const banner = await prisma.restaurantBanner.findFirst({ where: { id, restaurantId: me(res) }, select: { id: true } });
        if (!banner) throw new HttpError(404, "Bannière introuvable");
        await ownItem(data.menuItemId, res);
        return prisma.restaurantBanner.update({ where: { id }, data });
      },
      { partial: true },
    ),
  );
  router.delete("/banners/:id", async (req, res) => {
    const { count } = await prisma.restaurantBanner.deleteMany({ where: { id: req.params.id, restaurantId: me(res) } });
    res.status(count ? 204 : 404).end();
  });

  // --- Vidéos Nouveautés : 10 au plus, si l'équipe l'a activé pour ce restaurant ---
  router.use(restaurantReelsRouter(prisma, { files: config.files, frontendOrigin: config.frontendOrigin ?? "" }));

  router.get("/dashboard", async (_req, res) => {
    send(res, await panel.dashboard(session(res)));
  });

  // --- Commandes ---

  router.get("/orders", async (req, res) => {
    send(res, await panel.orders(session(res), req.query as Query));
  });

  // Pouls de l'espace restaurant : un seul appel léger, toutes les quelques secondes, au lieu de plusieurs minuteries
  // (compteurs du menu, alarme des tables, listes de la caisse et du tableau). Les écrans ne relisent leurs listes
  // complètes que quand « version » change. Une lecture de la base pour les commandes en cours, une pour les appels.
  // Tables d'un serveur : celles qui lui sont attribuées, et celles de ses zones sans serveur à elles.
  const waiterTableNumbers = async (waiterId: string, restaurantId: string) => (await waiterTables(prisma, waiterId, restaurantId)).map((t) => t.number);

  // « Mes tables » du serveur : ses tables, les appels en cours et les commandes de ses tables pas encore servies.
  router.get("/my-tables", async (_req, res) => {
    send(res, await panel.myTables(session(res)));
  });

  router.get("/pulse", async (_req, res) => {
    send(res, await panel.pulse(session(res)));
  });

  router.get("/orders/counts", async (req, res) => {
    send(res, await panel.orderCounts(session(res), req.query as Query));
  });

  router.get("/orders/:id", async (req, res) => {
    const order = await prisma.order.findFirst({
      where: { id: req.params.id, restaurantId: me(res) },
      include: {
        ...panelInclude,
        restaurant: { select: { name: true, phone: true, latitude: true, longitude: true, legalName: true, nif: true, rccm: true, kioskPayFirst: true } },
        items: { select: { id: true, menuItemId: true, name: true, variantName: true, addons: true, quantity: true, unitPrice: true } },
        edits: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!order) {
      res.status(404).json({ error: "Commande introuvable" });
      return;
    }
    // Le restaurant n'a pas à voir la part Zedeka du livreur ni le détail des encaissements.
    const { driverEarning: _d, cashCollectionId: _c, ...visible } = order;
    const shown = stepView(visible);
    const driver = shown.driver ? driverView(order.driver, order.restaurant) : null;
    // Note moyenne du livreur sur ses courses notées.
    const rated = driver ? await prisma.order.aggregate({ where: { driverId: driver.id, driverRating: { not: null } }, _avg: { driverRating: true } }) : null;
    const rating = rated?._avg.driverRating != null ? Math.round(rated._avg.driverRating * 10) / 10 : null;
    res.json({ ...shown, payBeforeKitchen: payBeforeKitchen(order, order.restaurant?.kioskPayFirst), restaurant: order.restaurant && { name: order.restaurant.name, phone: order.restaurant.phone }, driver: driver && { ...driver, rating } });
  });

  router.post(
    "/orders/:id/status",
    write(
      actionInput,
      async (data, id, res) => {
        await own("order", id, res);
        const current = await prisma.order.findUniqueOrThrow({ where: { id } });
        // Serveur : seulement « Servie » (prête → remise) sur une commande de ses tables.
        const waiter = waiterIdOf(res);
        if (waiter && (data.status !== "DELIVERED" || current.tableNumber == null || !(await waiterTableNumbers(waiter, me(res))).includes(current.tableNumber))) {
          throw new HttpError(403, "Vous ne pouvez marquer « Servie » que les commandes de vos tables");
        }
        if (!data.status || !canRestaurantMove(current.status, data.status as OrderStatus, current.fulfillment)) {
          throw new HttpError(409, "Action impossible à ce stade de la commande");
        }
        // Borne « en cuisine après paiement » : acceptée seulement une fois payée au comptoir (encaissée du même geste).
        const accepting = current.status === "PENDING" && (data.status === "CONFIRMED" || data.status === "PREPARING");
        const collectNow = accepting && current.paymentStatus !== "PAID" && current.kioskNumber != null && (await kioskPayFirstOf(prisma, me(res)));
        if (collectNow && !data.collected) throw new HttpError(409, "Encaissez d'abord cette commande au comptoir : elle part en cuisine après paiement");
        const update = await statusUpdate(prisma, current, data.status, { reason: data.reason, prepMinutes: data.prepMinutes, byRestaurant: true });
        if (collectNow) Object.assign(update, { paymentStatus: "PAID", paymentMethod: "CASH", counterPaidBy: actorOf(res).name, counterPaidAt: new Date() });
        if (current.status === "PENDING" && (data.status === "CONFIRMED" || data.status === "PREPARING")) {
          const actor = actorOf(res);
          Object.assign(update, { confirmedBy: actor.name, confirmedByRole: actor.role });
        }
        // Écrite seulement si personne n'a changé la commande entre-temps (annulée par Zedeka, autre écran).
        const { count } = await prisma.order.updateMany({ where: { id, status: current.status }, data: update as never });
        if (!count) throw new HttpError(409, "La commande vient de changer : rechargez-la");
        // Réponse à une commande qui a pu sonner « sans réponse » : la sonnerie s'arrête sur les autres appareils.
        if (current.status === "PENDING") endLateCall(config.notifier, current.restaurantId, current, data.status !== "CANCELLED");
        // Refus ou annulation : propositions retirées aux livreurs, stock des plats rendu (audit du 15 déc. 2026).
        if (data.status === "CANCELLED") await afterCancelled(prisma, id, new Date(), config.notifier);
        // Servie ou annulée : l'appel « plat prêt » envoyé au serveur se ferme.
        if ((data.status === "DELIVERED" || data.status === "CANCELLED") && current.tableNumber != null) await closeServeCalls(prisma, me(res), current.code);
        const order = await prisma.order.findUniqueOrThrow({ where: { id }, include: listInclude });
        if (update.paidFromDeposit) void alertLowDeposit(prisma, config.notifier, me(res));
        notifyCustomer(config.notifier, order, data.status as OrderStatus);
        const name = order.restaurant?.name ?? "Le restaurant";
        const step = RESTAURANT_STEP[data.status];
        if (step) {
          void config.notifier.staff("RESTAURANTS", {
            title: `${step.title} : ${order.code}`,
            body: data.status === "CANCELLED" ? `${name} : ${data.reason || "sans motif"}` : data.prepMinutes ? `${name} · prête dans ${data.prepMinutes} min` : name,
            url: data.status === "READY" ? "/admin/dispatch" : `/admin/commandes/${order.id}`,
            tag: `restaurant-${order.id}`,
            alarm: step.alarm,
          });
        }
        // Prête sans livreur : proposée tout de suite aux livreurs favoris (si le restaurant l'a réglé ainsi).
        if (data.status === "READY" && !order.driverId && order.fulfillment === "DELIVERY" && order.tableNumber == null) {
          void favoriteDispatch(prisma, config.notifier, new Date(), { restaurantId: me(res) }).catch((e) => console.error("livreurs favoris", e));
        }
        // « Prête » prévient aussi le livreur déjà affecté : plus besoin d'un second geste « Prévenir le livreur ».
        if (data.status === "READY" && shouldTellDriverReady(order)) {
          await prisma.order.update({ where: { id }, data: { restaurantMessage: DRIVER_MESSAGES.READY, restaurantMessageAt: new Date() } });
          void config.notifier
            .push("driver", order.driverId!, { title: `${name} · ${order.code}`, body: DRIVER_MESSAGES.READY, url: `/livreur/course/${order.id}`, tag: `restaurant-message-${order.id}` })
            .catch(() => 0);
        }
        return forRestaurant(order);
      },
      { partial: true },
    ),
  );

  // Modification d'une commande avant « Prête » : article manquant, quantité réduite, remplacement au même prix
  // ou moins cher. « quote » calcule sans enregistrer ; l'autre route enregistre et garde la trace dans OrderEdit.
  async function planEdit(id: string, body: unknown, res: Response) {
    const parsed = editInput.safeParse(body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Données invalides");
    const order = await prisma.order.findFirst({ where: { id, restaurantId: me(res) }, include: { items: true } });
    if (!order) throw new HttpError(404, "Commande introuvable");
    if (!EDITABLE_STATUSES.includes(order.status)) throw new HttpError(409, "La commande ne peut plus être modifiée");
    const ids = parsed.data.changes.map((c) => c.replacementId).filter((x): x is string => Boolean(x));
    const replacements = await prisma.menuItem.findMany({ where: { id: { in: ids }, restaurantId: me(res), available: true }, select: { id: true, name: true, price: true } });
    let plan;
    try {
      plan = planOrderEdit(order.items, parsed.data.changes, replacements);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const discount = Math.min(order.discount, plan.subtotal);
    const total = plan.subtotal - discount + order.deliveryFee + order.extraFee;
    // Déjà payée en ligne : la différence est à rembourser au client. Pas encore payée : le client paiera le
    // nouveau total, rien à rembourser (audit du 15 décembre 2026).
    const refund = order.paymentStatus === "PAID" ? Math.max(0, order.total - total) : 0;
    return { order, plan, reason: parsed.data.reason, discount, total, refund, commission: scaledCommission(order.commission, order.subtotal, plan.subtotal) };
  }

  router.post("/orders/:id/edit/quote", async (req, res) => {
    try {
      const q = await planEdit(req.params.id, req.body, res);
      res.json({ changes: q.plan.changes, subtotal: q.plan.subtotal, oldTotal: q.order.total, total: q.total, refund: q.refund });
    } catch (e) {
      if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });

  router.post("/orders/:id/edit", async (req, res) => {
    try {
      const q = await planEdit(req.params.id, req.body, res);
      const { order, plan } = q;
      // Verrou : la commande n'est réécrite que si elle n'a changé ni d'étape ni de montant depuis la lecture.
      // Deux écrans qui modifient en même temps (ou « Prête » pendant la modification) : le second reçoit 409
      // au lieu de supprimer deux fois les mêmes lignes et de compter deux fois le remboursement.
      const { count } = await prisma.order.updateMany({
        where: { id: order.id, restaurantId: me(res), status: { in: EDITABLE_STATUSES as OrderStatus[] }, total: order.total, subtotal: order.subtotal },
        data: { subtotal: plan.subtotal, discount: q.discount, total: q.total, commission: q.commission, refundDue: { increment: q.refund } },
      });
      if (!count) throw new HttpError(409, "La commande vient de changer : rechargez-la");
      await prisma.$transaction([
        ...plan.updates.map((u) => (u.quantity === 0 ? prisma.orderItem.delete({ where: { id: u.id } }) : prisma.orderItem.update({ where: { id: u.id }, data: { quantity: u.quantity } }))),
        ...plan.additions.map((a) => prisma.orderItem.create({ data: { ...a, orderId: order.id } })),
        prisma.orderEdit.create({ data: { orderId: order.id, reason: q.reason, changes: plan.changes, oldTotal: order.total, newTotal: q.total, refund: q.refund } }),
      ]);
      if (q.refund > 0) await markRefundDue(prisma, order.id, q.refund, `Commande modifiée par le restaurant : ${q.reason}`.slice(0, 200));
      await config.notifier.staff("ORDERS", {
        title: `Commande ${order.code} modifiée`,
        body: `${q.reason} · nouveau total ${q.total} FCFA${q.refund ? `, ${q.refund} FCFA à rembourser` : ""}`,
        url: `/admin/commandes/${order.id}`,
        tag: `edit-${order.id}`,
      });
      res.json({ total: q.total, refund: q.refund });
    } catch (e) {
      if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });

  // --- Caisse : encaissement au comptoir et messages au livreur ---

  // Espèces reçues au comptoir (retrait ou sur place) : la commande est payée, on garde qui a encaissé.
  // Une livraison est payée au livreur, pas au comptoir.
  router.post("/orders/:id/paid", async (req, res) => {
    const order = await prisma.order.findFirst({ where: { id: req.params.id, restaurantId: me(res) } });
    if (!order) {
      res.status(404).json({ error: "Commande introuvable" });
      return;
    }
    // Commande de la borne « en cuisine après paiement » : la caisse peut l'encaisser avant que la cuisine l'accepte.
    const payFirst = order.status === "PENDING" && order.kioskNumber != null && (await kioskPayFirstOf(prisma, me(res)));
    if (order.fulfillment !== "PICKUP" || order.status === "CANCELLED" || (order.status === "PENDING" && !payFirst)) {
      res.status(409).json({ error: "Encaissement au comptoir impossible pour cette commande" });
      return;
    }
    if (order.paymentStatus === "PAID") {
      res.status(409).json({ error: "Commande déjà payée" });
      return;
    }
    // Deux caisses qui encaissent en même temps, ou commande annulée entre-temps : une seule écriture passe.
    const { count } = await prisma.order.updateMany({
      where: { id: order.id, paymentStatus: { not: "PAID" }, status: { notIn: payFirst ? ["CANCELLED"] : ["CANCELLED", "PENDING"] } },
      // Payé au comptoir : en espèces, même si la commande prévoyait le mobile money. Sinon, à la remise, elle passerait
      // pour payée à Zedeka (dépôt débité ou relevé) alors que le restaurant a déjà encaissé.
      data: { paymentStatus: "PAID", paymentMethod: "CASH", counterPaidBy: actorOf(res).name, counterPaidAt: new Date() },
    });
    if (!count) {
      res.status(409).json({ error: "La commande vient de changer : rechargez-la" });
      return;
    }
    const updated = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: listInclude });
    res.json({ ...forRestaurant(updated), payBeforeKitchen: payFirst });
  });

  // Message rapide au livreur de la commande (notification sur son téléphone).
  router.post("/orders/:id/driver-message", async (req, res) => {
    const parsed = z
      .object({ kind: z.enum(["READY_SOON", "READY", "WAITING", "CUSTOM"]), text: z.string().trim().min(2).max(160).optional() })
      .refine((v) => v.kind !== "CUSTOM" || !!v.text, "Écrivez le message")
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const order = await prisma.order.findFirst({ where: { id: req.params.id, restaurantId: me(res) }, include: { restaurant: { select: { name: true } } } });
    if (!order) {
      res.status(404).json({ error: "Commande introuvable" });
      return;
    }
    if (!order.driverId || !["CONFIRMED", "PREPARING", "READY"].includes(order.status)) {
      res.status(409).json({ error: "Aucun livreur à prévenir pour cette commande" });
      return;
    }
    const body = parsed.data.kind === "CUSTOM" ? parsed.data.text! : DRIVER_MESSAGES[parsed.data.kind];
    // Gardé sur la commande : l'accueil du livreur le montre même sans notification.
    await prisma.order.update({ where: { id: order.id }, data: { restaurantMessage: body, restaurantMessageAt: new Date() } });
    const sent = await config.notifier.push("driver", order.driverId, {
      title: `${order.restaurant?.name ?? "Restaurant"} · ${order.code}`,
      body,
      url: `/livreur/course/${order.id}`,
      tag: `restaurant-message-${order.id}`,
    });
    res.json({ sent });
  });

  // --- Livreurs favoris et livraisons enregistrées par le restaurant (src/favorites.ts) ---

  mountFavoriteRoutes(router, prisma, config.notifier, {
    owner: (res) => ({ restaurantId: me(res) }),
    ownerName: async (res) => (await prisma.restaurant.findUnique({ where: { id: me(res) }, select: { name: true } }))?.name ?? "Un restaurant",
    canManage: (res) => actorOf(res).role !== "CASHIER",
    actorName: (res) => actorOf(res).name,
    favoriteFirst: async (res) => (await prisma.restaurant.findUnique({ where: { id: me(res) }, select: { favoriteFirst: true } }))?.favoriteFirst ?? true,
    setFavoriteFirst: async (res, favoriteFirst) => {
      await prisma.restaurant.update({ where: { id: me(res) }, data: { favoriteFirst } });
    },
  });

  // Prix d'une livraison enregistrée par le restaurant : grille repas des réglages, du restaurant au client.
  async function priceDelivery(input: z.infer<typeof deliveryInput>, res: Response) {
    const restaurant = await prisma.restaurant.findUniqueOrThrow({ where: { id: me(res) }, select: { id: true, name: true, zoneId: true, latitude: true, longitude: true } });
    const drop = input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude } : null;
    const zoneIds = [drop && (await zoneForPoint(prisma, drop)), restaurant.zoneId].filter((id): id is string => !!id);
    const zones = zoneIds.length ? await prisma.zone.findMany({ where: { id: { in: zoneIds } } }) : [];
    const zone = zoneIds.map((id) => zones.find((z) => z.id === id)).find((z) => z !== undefined);
    if (!zone) throw new HttpError(400, "Zone de livraison inconnue : placez le client sur la carte");
    const settings = await getSettings(prisma);
    const km = await foodRoadKm({ point: drop }, { point: restaurant, zone: zones.find((z) => z.id === restaurant.zoneId) });
    const fee = foodDeliveryFee(settings, km);
    return { restaurant, drop, zone, km, fee, toCollect: input.amount + fee };
  }

  router.post("/deliveries/quote", async (req, res) => {
    const parsed = deliveryInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const p = await priceDelivery(parsed.data, res);
      res.json({ fee: p.fee, km: p.km, zone: p.zone.name, toCollect: p.toCollect });
    } catch (e) {
      if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });

  // « Nouvelle livraison » : client venu par téléphone, WhatsApp… La commande est prête au restaurant ; le livreur
  // encaisse à la porte les plats (montant saisi, 0 si déjà payé au restaurant) et la livraison. Les plats sont
  // réglés au restaurant comme une commande de l'appli (dépôt ou paiement sur place, src/deposit.ts).
  router.post("/deliveries", async (req, res) => {
    const parsed = deliveryInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const input = parsed.data;
    try {
      const p = await priceDelivery(input, res);
      if (input.route === "FAVORITE" && !(await prisma.favoriteDriver.count({ where: { restaurantId: me(res), status: "ACTIVE" } }))) {
        throw new HttpError(409, "Aucun livreur favori n'a encore accepté votre invitation : choisissez « Demande ouverte »");
      }
      const now = new Date();
      const actor = actorOf(res);
      const once = await createOrderOnceByKey(prisma, input.clientKey, { restaurantId: me(res) }, () => createOrderWithCode(prisma, {
        type: "FOOD",
        fulfillment: "DELIVERY",
        source: "RESTAURANT",
        clientKey: input.clientKey ?? null,
        dispatchRoute: input.route,
        restaurantId: me(res),
        zoneId: p.zone.id,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        address: input.address,
        latitude: p.drop?.latitude ?? null,
        longitude: p.drop?.longitude ?? null,
        distanceKm: p.km,
        note: input.note || null,
        paymentMethod: "CASH",
        subtotal: input.amount,
        deliveryFee: p.fee,
        total: p.toCollect,
        commission: 0,
        status: "READY",
        confirmedAt: now,
        readyAt: now,
        confirmedBy: actor.name,
        confirmedByRole: actor.role,
      })).catch((e) => {
        throw e instanceof ClientKeyTakenError ? new HttpError(e.status, e.message) : e;
      });
      const order = once.order;
      // Envoi déjà reçu : la livraison existante est renvoyée, sans nouvelle alerte ni nouvel envoi au livreur.
      if (!once.duplicate && input.route === "FAVORITE") await favoriteDispatch(prisma, config.notifier, now, { restaurantId: me(res) });
      if (!once.duplicate) void config.notifier.staff("RESTAURANTS", {
        title: `Livraison du restaurant : ${order.code}`,
        body: `${p.restaurant.name} · ${input.route === "FAVORITE" ? "à son livreur favori" : "demande ouverte"} · à encaisser ${formatFcfa(p.toCollect)}`,
        url: `/admin/commandes/${order.id}`,
        tag: `restaurant-${order.id}`,
        alarm: input.route === "OPEN",
      });
      const origin = (config.frontendOrigin ?? "").replace(/\/$/, "");
      const track = `${origin}/commande/${order.code}`;
      const hello = `Bonjour ${input.customerName.split(" ")[0]}, `;
      const text = `${hello}votre commande ${p.restaurant.name} arrive avec un livreur Zedeka. À payer à la livraison : ${formatFcfa(p.toCollect)}. Suivez-la ici : ${track}`;
      const to = normalizePhone(input.customerPhone);
      const fresh = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: panelInclude });
      res.status(201).json({
        order: forRestaurant(fresh),
        message: { text, whatsappUrl: `https://wa.me/${to ? to.slice(1) : ""}?text=${encodeURIComponent(text)}`, trackUrl: track },
      });
    } catch (e) {
      if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });

  // --- Équipe du restaurant (gérant et manageuse) ---

  // Serveur : ses zones et ses tables, affichées dans la liste de l'équipe.
  const memberSelect = {
    id: true,
    name: true,
    email: true,
    role: true,
    active: true,
    lastLoginAt: true,
    createdAt: true,
    zones: { select: { name: true }, orderBy: { sortOrder: "asc" } },
    tables: { select: { number: true }, orderBy: { number: "asc" } },
  } as const;
  const memberInput = z.object({
    name: z.string().trim().min(2, "Nom : 2 caractères minimum").max(80),
    email: z.string().trim().toLowerCase().email("Adresse e-mail invalide").max(120),
    password: newPassword,
    role: z.enum(["MANAGER", "CASHIER", "WAITER"]).default("CASHIER"),
    active: z.boolean().default(true),
  });
  const teamOnly = (res: Response) => {
    if (actorOf(res).role === "CASHIER" || actorOf(res).role === "WAITER") throw new HttpError(403, "Accès réservé au gérant ou à la manageuse");
  };
  // Une adresse sert à une seule connexion : ni celle d'un gérant, ni celle d'un autre membre.
  const emailFree = async (email: string) => {
    if (await prisma.restaurant.findUnique({ where: { ownerEmail: email }, select: { id: true } })) {
      throw new HttpError(409, "Cette adresse est déjà utilisée par un compte restaurant");
    }
  };

  router.get("/team", async (_req, res) => {
    if (actorOf(res).role === "CASHIER" || actorOf(res).role === "WAITER") {
      res.status(403).json({ error: "Accès réservé au gérant ou à la manageuse" });
      return;
    }
    res.json(await prisma.restaurantStaff.findMany({ where: { restaurantId: me(res) }, orderBy: [{ active: "desc" }, { role: "asc" }, { name: "asc" }], select: memberSelect }));
  });

  router.post(
    "/team",
    write(memberInput, async ({ password, ...data }, _id, res) => {
      teamOnly(res);
      if (!mayManageMember(actorOf(res).role, data.role)) throw new HttpError(403, "Seul le gérant ajoute une manageuse");
      await emailFree(data.email);
      const count = await prisma.restaurantStaff.count({ where: { restaurantId: me(res) } });
      if (count >= 30) throw new HttpError(400, "30 membres au maximum");
      return prisma.restaurantStaff.create({ data: { ...data, restaurantId: me(res), passwordHash: await bcrypt.hash(password, 10) }, select: memberSelect });
    }),
  );

  router.patch(
    "/team/:id",
    write(
      memberInput,
      async ({ password, ...data }, id, res) => {
        teamOnly(res);
        const actor = actorOf(res);
        const target = await prisma.restaurantStaff.findFirst({ where: { id, restaurantId: me(res) } });
        if (!target) throw new HttpError(404, "Membre introuvable");
        if (!mayManageMember(actor.role, target.role) || (data.role && !mayManageMember(actor.role, data.role))) {
          throw new HttpError(403, "Seul le gérant gère les manageuses");
        }
        if (data.email && data.email !== target.email) await emailFree(data.email);
        // Mot de passe changé ou compte désactivé : les sessions ouvertes du membre sont fermées.
        const revoke = password || data.active === false || (data.role && data.role !== target.role);
        return prisma.restaurantStaff.update({
          where: { id },
          data: { ...data, ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}), ...(revoke ? { sessionsValidFrom: new Date() } : {}) },
          select: memberSelect,
        });
      },
      { partial: true },
    ),
  );

  router.delete("/team/:id", async (req, res) => {
    const actor = actorOf(res);
    const target = await prisma.restaurantStaff.findFirst({ where: { id: req.params.id, restaurantId: me(res) } });
    if (!target) {
      res.status(404).json({ error: "Membre introuvable" });
      return;
    }
    if (!mayManageMember(actor.role, target.role)) {
      res.status(403).json({ error: "Seul le gérant gère les manageuses" });
      return;
    }
    // Ses tables et zones n'ont plus de serveur (toute l'équipe est prévenue), ses appareils ne sonnent plus.
    await prisma.restaurantTable.updateMany({ where: { waiterId: target.id }, data: { waiterId: null } });
    await prisma.tableZone.updateMany({ where: { waiterId: target.id }, data: { waiterId: null } });
    await prisma.pushSubscription.deleteMany({ where: { role: "restaurant-waiter", subject: target.id } });
    await prisma.restaurantStaff.delete({ where: { id: target.id } });
    res.status(204).end();
  });

  // --- Carte ---

  router.get("/menu", async (_req, res) => {
    // Variantes et suppléments lus par restaurant : une carte de plus de 100 plats dépasserait la limite de D1.
    const [items, addons, relations] = await Promise.all([
      prisma.menuItem.findMany({ where: { restaurantId: me(res) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
      prisma.addon.findMany({ where: { restaurantId: me(res) }, orderBy: { name: "asc" } }),
      menuRelations(prisma, me(res)),
    ]);
    const menuItems = items.map((m) => ({ ...m, variants: relations.variants(m.id), addons: relations.addons(m.id).map(({ id }) => ({ id })) }));
    res.json({ menuItems, addons });
  });

  // Photo d'un plat envoyée depuis le téléphone ou l'ordinateur ; le lien renvoyé va ensuite dans imageUrl.
  router.post("/images", rawImage, async (req, res) => {
    if (!config.files) {
      res.status(503).json({ error: "Envoi de photos indisponible" });
      return;
    }
    await storeMenuImage(req, res, config.files, me(res), config.frontendOrigin ?? "");
  });

  router.post(
    "/items",
    write(menuItemInput, async (data, _id, res) => {
      const [count, restaurant] = await Promise.all([
        prisma.menuItem.count({ where: { restaurantId: me(res) } }),
        prisma.restaurant.findUnique({ where: { id: me(res) }, select: { name: true, reviewNewItems: true } }),
      ]);
      // Vérification des nouveaux articles (réglée par l'admin) : l'article reste masqué jusqu'à ce que
      // l'équipe le regarde et le rende disponible.
      const review = !!restaurant?.reviewNewItems;
      const item = await prisma.menuItem.create({ data: { ...data, ...(review ? { available: false } : {}), sortOrder: data.sortOrder || count, restaurantId: me(res) } });
      await noteStockEdit(prisma, item, null, item.stock, actorOf(res).name);
      if (review) {
        void config.notifier.staff("RESTAURANTS", {
          title: `Article à vérifier : ${item.name}`,
          body: `${restaurant?.name ?? "Un commerce"} a ajouté un article. Il reste masqué jusqu'à ce que vous le rendiez disponible.`,
          url: `/admin/restaurants/${me(res)}`,
          tag: `review-item-${item.id}`,
        });
      }
      return { ...item, pendingReview: review };
    }),
  );
  // Ordre de la carte : le gérant remonte ses plats et rubriques les plus demandés.
  router.put("/menu-order", write(menuOrderInput, ({ ids }, _id, res) => saveMenuOrder(prisma, me(res), ids)));
  router.patch(
    "/items/:id",
    write(
      menuItemInput,
      async (data, id, res) => {
        await own("menuItem", id, res);
        return updateMenuItem(prisma, id, data, actorOf(res).name);
      },
      { partial: true },
    ),
  );
  router.put(
    "/items/:id/variants",
    write(
      variantsInput,
      async (data, id, res) => {
        await own("menuItem", id, res);
        await prisma.menuVariant.deleteMany({ where: { menuItemId: id } });
        await prisma.menuVariant.createMany({ data: (data.variants ?? []).map((v, i) => ({ ...v, sortOrder: i, menuItemId: id })) });
        return prisma.menuVariant.findMany({ where: { menuItemId: id }, orderBy: { sortOrder: "asc" } });
      },
      { partial: true },
    ),
  );
  router.put(
    "/items/:id/addons",
    write(
      itemAddonsInput,
      async (data, id, res) => {
        await own("menuItem", id, res);
        const addons = await prisma.addon.findMany({ where: { id: { in: data.addonIds ?? [] }, restaurantId: me(res) } });
        return prisma.menuItem.update({
          where: { id },
          data: { addons: { set: addons.map((a) => ({ id: a.id })) } },
          include: { addons: { select: { id: true } } },
        });
      },
      { partial: true },
    ),
  );
  router.post("/addons", write(addonInput, (data, _id, res) => prisma.addon.create({ data: { ...data, restaurantId: me(res) } })));
  router.patch(
    "/addons/:id",
    write(
      addonInput,
      async (data, id, res) => {
        await own("addon", id, res);
        return prisma.addon.update({ where: { id }, data });
      },
      { partial: true },
    ),
  );

  // --- Tables (commande sur place par QR code) ---

  // --- Stock complet des plats et articles (src/menuStock.ts) : entrées, pertes, inventaire, alertes, historique ---

  // Module « Stock des articles vendus » : toutes les routes /stock, allumé par l'équipe (src/modules.ts).
  router.use("/stock", requireModule(prisma, me, "stockEnabled"));
  const stockSelect = { id: true, name: true, category: true, price: true, stock: true, costPrice: true, stockAlertAt: true, available: true } as const;
  const notWaiter = (res: Response) => {
    if (actorOf(res).role === "WAITER") throw new HttpError(403, "Réservé au gérant, à la manageuse et à la caisse");
  };
  router.get("/stock", async (_req, res) => {
    const items = await prisma.menuItem.findMany({ where: { restaurantId: me(res) }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }], select: stockSelect });
    res.json(items.map((i) => ({ ...i, low: isLowMenuStock(i) })));
  });
  router.get("/stock/moves", async (req, res) => {
    const itemId = typeof req.query.itemId === "string" ? req.query.itemId : undefined;
    const moves = await prisma.menuStockMove.findMany({
      where: { restaurantId: me(res), ...(itemId ? { menuItemId: itemId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, kind: true, quantity: true, stockAfter: true, unitCost: true, note: true, by: true, orderId: true, createdAt: true, menuItem: { select: { id: true, name: true } } },
    });
    res.json(moves);
  });
  router.post(
    "/stock/:id/moves",
    write(
      z.object({
        kind: z.enum(MANUAL_KINDS),
        quantity: z.number().int().min(-100_000).max(100_000).optional(),
        counted: z.number().int().min(0).max(100_000).optional(),
        unitCost: z.number().int().min(0).max(100_000_000).nullish(),
        note: z.string().trim().max(200).nullish(),
      }),
      async (data, id, res) => {
        notWaiter(res);
        if (data.kind === "INVENTORY" && data.counted === undefined) throw new HttpError(400, "Indiquez la quantité comptée");
        const move = await recordManualMove(prisma, me(res), id, data, actorOf(res).name);
        const item = await prisma.menuItem.findUniqueOrThrow({ where: { id }, select: stockSelect });
        return { move, item: { ...item, low: isLowMenuStock(item) } };
      },
    ),
  );
  // Réglages du stock d'un article : suivi ou non (quantité de départ), prix d'achat, seuil d'alerte.
  router.patch(
    "/stock/:id",
    write(
      z.object({
        stock: z.number().int().min(0).max(100_000).nullable(),
        costPrice: z.number().int().min(0).max(100_000_000).nullable(),
        stockAlertAt: z.number().int().min(0).max(100_000).nullable(),
      }),
      async (data, id, res) => {
        notWaiter(res);
        if (actorOf(res).role === "CASHIER" && Object.keys(data).some((k) => k !== "stock")) throw new HttpError(403, "Réservé au gérant ou à la manageuse");
        await own("menuItem", id, res);
        const item = await updateMenuItem(prisma, id, data, actorOf(res).name);
        return { ...item, low: isLowMenuStock(item) };
      },
      { partial: true },
    ),
  );

  // --- Stock de cuisine (src/kitchenStock.ts) : ingrédients, achats, sorties vers la cuisine, pertes, inventaire ---

  router.use("/kitchen-stock", requireModule(prisma, me, "kitchenStockEnabled"));
  // Montres des serveurs (src/watches.ts) : gérant et manageuse (le rôle bloque la caissière et le serveur).
  router.use("/watches", requireModule(prisma, me, "watchesEnabled"), watchPanelRouter(prisma, me));
  const managerOnly = (res: Response) => {
    if (!["OWNER", "MANAGER"].includes(actorOf(res).role)) throw new HttpError(403, "Réservé au gérant ou à la manageuse");
  };
  const ingredientInput = z.object({
    name: z.string().trim().min(1, "Nom de l'ingrédient").max(60),
    unit: z.enum(UNITS),
    quantity: z.number().min(0).max(1_000_000).optional(),
    alertAt: z.number().min(0).max(1_000_000).nullish(),
    costPrice: z.number().int().min(0).max(100_000_000).nullish(),
    packLabel: z.string().trim().max(30).nullish(),
    packSize: z.number().positive().max(100_000).nullish(),
  });
  const withLow = <T extends { quantity: number; alertAt: number | null }>(i: T) => ({ ...i, low: isLowIngredient(i) });
  router.get("/kitchen-stock", async (_req, res) => {
    notWaiter(res);
    const items = await prisma.ingredient.findMany({ where: { restaurantId: me(res), active: true }, orderBy: { name: "asc" } });
    res.json(items.map(withLow));
  });
  router.post(
    "/kitchen-stock",
    write(ingredientInput, async (data, _id, res) => {
      managerOnly(res);
      return withLow(await createIngredient(prisma, me(res), data, actorOf(res).name));
    }),
  );
  router.patch(
    "/kitchen-stock/:id",
    write(
      ingredientInput.omit({ quantity: true }).extend({ active: z.boolean() }),
      async (data, id, res) => {
        managerOnly(res);
        if (!(await prisma.ingredient.findFirst({ where: { id, restaurantId: me(res) }, select: { id: true } }))) throw new HttpError(404, "Introuvable");
        return withLow(await prisma.ingredient.update({ where: { id }, data: { ...data, packLabel: data.packLabel || null } }));
      },
      { partial: true },
    ),
  );
  router.post(
    "/kitchen-stock/:id/moves",
    write(
      z.object({
        kind: z.enum(MOVE_KINDS),
        quantity: z.number().min(-1_000_000).max(1_000_000).optional(),
        packs: z.number().positive().max(10_000).optional(),
        counted: z.number().min(0).max(1_000_000).optional(),
        unitCost: z.number().int().min(0).max(100_000_000).nullish(),
        totalCost: z.number().int().min(0).max(1_000_000_000).nullish(),
        supplier: z.string().trim().max(60).nullish(),
        note: z.string().trim().max(200).nullish(),
      }),
      async (data, id, res) => {
        notWaiter(res);
        if (data.kind === "INVENTORY" && data.counted === undefined) throw new HttpError(400, "Indiquez la quantité comptée");
        if (data.kind === "ADJUST") managerOnly(res);
        return recordIngredientMove(prisma, me(res), id, data, actorOf(res).name);
      },
    ),
  );
  router.get("/kitchen-stock/moves", async (req, res) => {
    notWaiter(res);
    const ingredientId = typeof req.query.ingredientId === "string" ? req.query.ingredientId : undefined;
    const moves = await prisma.ingredientMove.findMany({
      where: { restaurantId: me(res), ...(ingredientId ? { ingredientId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, kind: true, quantity: true, stockAfter: true, unitCost: true, totalCost: true, supplier: true, note: true, by: true, createdAt: true, ingredient: { select: { id: true, name: true, unit: true } } },
    });
    res.json(moves);
  });
  // Recettes (étape 2, facultatives) : plats qui en ont une, avec leur coût de revient et leur marge.
  router.get("/kitchen-stock/recipes", async (_req, res) => {
    notWaiter(res);
    res.json(await recipeCosts(prisma, me(res)));
  });
  router.put(
    "/kitchen-stock/recipes/:id",
    write(
      z.object({ lines: z.array(z.object({ ingredientId: z.string().min(1).max(60), quantity: z.number().min(0).max(10_000) })).max(40) }),
      async (data, id, res) => {
        managerOnly(res);
        await setRecipe(prisma, me(res), id, data.lines);
        return (await recipeCosts(prisma, me(res))).find((d) => d.menuItemId === id) ?? { menuItemId: id, lines: [] };
      },
    ),
  );
  // Bilan : 1 à 92 jours jusqu'à aujourd'hui (heure de Lomé = UTC).
  router.get("/kitchen-stock/report", async (req, res) => {
    managerOnly(res);
    const days = Math.min(92, Math.max(1, Number(req.query.days) || 7));
    const to = new Date();
    to.setUTCHours(24, 0, 0, 0);
    res.json(await kitchenReport(prisma, me(res), new Date(to.getTime() - days * 86_400_000), to));
  });

  router.use("/tables", tablesRouter(prisma, (_req, res) => me(res)));

  // --- Caisse comptoir : commande saisie pour un client présent (src/counter.ts), caissière comprise ---

  router.use(
    "/counter-orders",
    requireModule(prisma, me, "counterEnabled"),
    counterRouter(prisma, me, actorOf, async (id) => forRestaurant(await prisma.order.findUniqueOrThrow({ where: { id }, include: listInclude }))),
  );

  // --- Réservations de table (src/reservations.ts), caissière comprise ---

  router.use("/reservations", requireModule(prisma, me, "reservationsEnabled"), reservationsRouter(prisma, me, actorOf));

  // --- Avis clients de la tablette d'avis (src/feedback.ts), gérant et manageuse ---

  router.use("/feedback", requireModule(prisma, me, "feedbackEnabled"), feedbackPanelRouter(prisma, me));

  // --- Vente en live (src/liveSale.ts) : paniers notés pendant un live TikTok, gérant et manageuse ---

  router.use(
    "/live-sales",
    requireModule(prisma, me, "liveEnabled"),
    liveSaleRouter(prisma, me, {
      whatsapp: () => zedekaWhatsapp(prisma, config.zedekaWhatsapp ?? ""),
      invite: config.liveInvite,
      reader: config.liveReader,
      analyzer: config.liveAnalyzer,
      aiReady: !!config.liveAnalyzer,
    }),
  );

  // --- Borne de commande (kiosque) : lien de la tablette posée dans le restaurant ---

  router.use("/kiosk", requireModule(prisma, me, "kioskEnabled"), kioskPanelRouter(prisma, me));

  // --- Sonnerie de table : appels des clients assis (toute l'équipe, caissière comprise) ---

  router.use("/table-calls", tableCallPanelRouter(prisma, me, (res) => (actorOf(res).memberId ? actorOf(res).name : ""), Date.now, waiterIdOf, config.notifier));

  // --- Réglages et relevés ---

  router.patch(
    "/settings",
    write(
      settingsInput,
      async (data, _id, res) => {
        const min = data.deliveryTimeMin;
        const max = data.deliveryTimeMax;
        if (min !== undefined && max !== undefined && min > max) throw new HttpError(400, "Le délai minimum dépasse le maximum");
        if (data.callHelpMin !== undefined || data.callManagerMin !== undefined) {
          const cur = await prisma.restaurant.findUniqueOrThrow({ where: { id: me(res) }, select: { callHelpMin: true, callManagerMin: true } });
          const help = data.callHelpMin !== undefined ? data.callHelpMin : cur.callHelpMin;
          const manager = data.callManagerMin !== undefined ? data.callManagerMin : cur.callManagerMin;
          if (help != null && manager != null && manager <= help) throw new HttpError(400, "Le gérant est prévenu après les serveurs : choisissez un délai plus long");
        }
        if (actorOf(res).role !== "OWNER" && OWNER_SETTINGS_FIELDS.some((f) => data[f] !== undefined)) {
          throw new HttpError(403, "Le numéro, l'adresse, le logo, le numéro de reversement et les mentions légales sont réservés au gérant");
        }
        const r = await prisma.restaurant.update({ where: { id: me(res) }, data: { ...data, ...(data.temporarilyClosed === false ? { closedUntil: null } : {}) }, omit: RESTAURANT_SECRETS });
        return { ...r, openingHours: parseHours(r.openingHours), availability: availability(r) };
      },
      { partial: true },
    ),
  );

  // Ventes du mois pour le comptable (module B étape 1) : une ligne par commande, export CSV fait par le site.
  router.get("/sales-export", async (req, res) => {
    const month = typeof req.query.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month) ? req.query.month : new Date().toISOString().slice(0, 7);
    const start = new Date(`${month}-01T00:00:00.000Z`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const rows = await prisma.order.findMany({
      where: { restaurantId: me(res), createdAt: { gte: start, lt: end } },
      orderBy: { createdAt: "asc" },
      select: { code: true, createdAt: true, status: true, fulfillment: true, tableNumber: true, customerName: true, subtotal: true, discount: true, commission: true, paymentMethod: true, paymentStatus: true },
    });
    res.json({ month, rows });
  });

  // Dépenses du commerce et reste de la journée (module R) : gérant et manageuse seulement (pas dans CASHIER_ROUTES).
  router.use("/expenses", shopExpensesRouter(prisma, me, (res) => actorOf(res).name));

  // Clôture de caisse du soir (module K) : la caissière aussi (voir CASHIER_ROUTES).
  router.use("/cash-closing", cashClosingRouter(prisma, me, (res) => actorOf(res).name));

  // Kit « Commandez chez nous » : ce que l'affiche QR et le lien partagé ont rapporté ces 30 derniers jours.
  router.get("/direct-orders", async (_req, res) => {
    res.json(await directStats(prisma, me(res)));
  });

  router.get("/settlements", async (_req, res) => {
    const [settlements, pending] = await Promise.all([
      prisma.restaurantSettlement.findMany({ where: { restaurantId: me(res) }, orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.order.findMany({
        where: { restaurantId: me(res), type: "FOOD", status: "DELIVERED", settlementId: null, ...SETTLED_BY_STATEMENT },
        select: { subtotal: true, commission: true, fulfillment: true, paymentMethod: true, discount: true, promoPayer: true },
      }),
    ]);
    // Ventes payées à Zedeka ; la commission des retraits encaissés au comptoir vient en déduction.
    const sales = pending.reduce((s, o) => s + owedSubtotal(o), 0);
    const commission = pending.reduce((s, o) => s + o.commission, 0);
    // Codes promo payés par le restaurant sur des commandes encaissées par Zedeka : retenus sur le versement.
    const promoCost = pending.reduce((s, o) => s + restaurantPromoCost(o), 0);
    const { subscriptionFee, plan } = await prisma.restaurant.findUniqueOrThrow({ where: { id: me(res) }, select: { subscriptionFee: true, plan: true } });
    // Dépôt Zedeka : solde et mouvements récents (vide tant que Zedeka n'a rien déposé).
    const [balance, movements, { depositLowThreshold }] = await Promise.all([depositBalance(prisma, me(res)), depositMovements(prisma, me(res)), getSettings(prisma)]);
    res.json({
      settlements,
      pending: { orders: pending.length, sales, commission, promoCost, amountDue: sales - commission - promoCost },
      subscriptionFee,
      plan,
      deposit: { ...balance, low: balance.active && balance.balance < depositLowThreshold, threshold: depositLowThreshold, movements: balance.active ? movements : [] },
    });
  });

  return router;
}
