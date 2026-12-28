import type { PrismaClient } from "@prisma/client";
import { ON_SITE_ONLY } from "./onSiteOnly.js";
import { z } from "zod";
import { foodDeliveryFee, zoneForPoint } from "./delivery.js";
import { foodRoadKm } from "./roadDistance.js";
import type { Notifier } from "./notify.js";
import { staffNewOrder } from "./restaurantReach.js";
import { availability } from "./openingHours.js";
import { formatFcfa, priceOrder, type CartLine } from "./pricing.js";
import { withShopAddons } from "./menuRelations.js";
import { OutOfStock, takeStock } from "./stock.js";
import { createOrderWithCode, effectiveCommissionRate, getSettings } from "./util.js";
import { billingError } from "./companies.js";

// Repas planifiés : le client commande à l'avance pour une heure donnée (ONCE, jusqu'à 7 jours), ou prend une
// formule cantine (WEEKLY : jours de la semaine et heure fixes, sur 1 à 4 semaines). Rien n'est envoyé au restaurant
// avant l'heure : 60 min avant chaque livraison, la tâche de chaque minute crée la vraie commande avec les prix du
// moment (mêmes règles que POST /orders, sans code promo), et le restaurant la reçoit comme une commande normale,
// avec « Repas planifié pour 12:30 » dans la note. Paiement en espèces à la livraison (mobile money à venir).
// Restaurant fermé ou plat épuisé à ce moment : la livraison du jour est sautée et le client prévenu.
// Heures en UTC, qui est l'heure de Lomé.

export const LEAD_MS = 60 * 60_000; // commande créée 60 min avant l'heure de livraison
export const LATEST_MS = 20 * 60_000; // moins de 20 min avant la livraison : trop tard pour préparer le repas
export const MIN_NOTICE_MS = 90 * 60_000; // un repas planifié se prévoit au moins 1 h 30 à l'avance
export const MAX_AHEAD_DAYS = 7;
export const MAX_WEEKS = 4;
const HOUR = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const plannedInput = z
  .object({
    restaurantSlug: z.string().min(1),
    kind: z.enum(["ONCE", "WEEKLY"]).default("ONCE"),
    deliverAt: z.string().datetime({ offset: true }).optional(),
    time: z.string().regex(HOUR, "Heure invalide (ex. 12:30)").optional(),
    days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    weeks: z.number().int().min(1).max(MAX_WEEKS).default(1),
    customerName: z.string().trim().min(2).max(80),
    customerPhone: z.string().trim().regex(/^\+?[0-9 ]{8,15}$/, "Numéro de téléphone invalide"),
    address: z.string().trim().max(300).default(""),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    note: z.string().trim().max(300).optional(),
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
  })
  .refine((p) => (p.kind === "ONCE" ? !!p.deliverAt : !!p.time && !!p.days?.length), { message: "Choisissez le jour et l'heure de livraison" });
export type PlannedInput = z.infer<typeof plannedInput>;

export const hhmmOf = (d: Date) => d.toISOString().slice(11, 16);
const atTime = (day: Date, time: string) => {
  const [h, m] = time.split(":").map(Number);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, m));
};
export const parseDays = (raw: string | null | undefined) =>
  (raw ?? "")
    .split(",")
    .filter((d) => d.trim() !== "")
    .map((d) => Number(d))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);

type Schedule = { kind: string; deliverAt: Date | null; deliverTime: string; days: string | null; endsAt: Date | null };

// Prochaine livraison strictement après `after` (null : plus rien de prévu).
export function nextDelivery(plan: Schedule, after: Date): Date | null {
  if (plan.kind !== "WEEKLY") return plan.deliverAt && plan.deliverAt > after ? plan.deliverAt : null;
  const days = parseDays(plan.days);
  if (!days.length) return null;
  for (let i = 0; i <= 7; i++) {
    const day = new Date(after.getTime() + i * 86_400_000);
    if (!days.includes(day.getUTCDay())) continue;
    const at = atTime(day, plan.deliverTime);
    if (at <= after) continue;
    return plan.endsAt && at > plan.endsAt ? null : at;
  }
  return null;
}

// Heure choisie par le client : assez tôt pour le restaurant, pas plus de 7 jours à l'avance.
export function scheduleError(kind: "ONCE" | "WEEKLY", first: Date | null, now: Date): string | null {
  if (!first) return "Aucune livraison possible avec ces jours et cette heure";
  if (first.getTime() - now.getTime() < MIN_NOTICE_MS) return kind === "ONCE" ? "Planifiez au moins 1 h 30 à l'avance" : null;
  if (kind === "ONCE" && first.getTime() - now.getTime() > MAX_AHEAD_DAYS * 86_400_000) return "Planifiez au plus 7 jours à l'avance";
  return null;
}

// Heure d'envoi au restaurant d'une livraison prévue à `deliverAt` : 60 min avant, ou dès l'ouverture du restaurant
// si elle tombe dans cette heure (audit du 15 décembre 2026 : un repas de 11 h 30 chez un restaurant qui ouvre à
// 11 h était refusé). null : le restaurant n'ouvre pas assez tôt (au moins 20 min avant la livraison).
type Openable = Parameters<typeof availability>[0];
export function sendTimeFor(restaurant: Openable, deliverAt: Date): Date | null {
  for (let t = deliverAt.getTime() - LEAD_MS; t <= deliverAt.getTime() - LATEST_MS; t += 60_000) {
    if (availability(restaurant, new Date(t)).open) return new Date(t);
  }
  return null;
}

const DAY_NAMES = ["le dimanche", "le lundi", "le mardi", "le mercredi", "le jeudi", "le vendredi", "le samedi"];

// Formule cantine : chaque jour choisi est vérifié (pas seulement le premier). Repas unique : sa date.
// Renvoie le message d'erreur, ou null.
export function openingError(restaurant: Openable, schedule: Schedule, first: Date): string | null {
  const dates = [first];
  if (schedule.kind === "WEEKLY") {
    let after = first;
    for (let i = 1; i < 7; i++) {
      const next = nextDelivery({ ...schedule, endsAt: null }, after);
      if (!next) break;
      dates.push(next);
      after = next;
    }
  }
  for (const d of dates) {
    if (sendTimeFor(restaurant, d)) continue;
    const when = schedule.kind === "WEEKLY" ? `${DAY_NAMES[d.getUTCDay()]} à ${hhmmOf(d)}` : "à cette heure";
    return `Le restaurant sera fermé ${when} : choisissez une autre heure.`;
  }
  return null;
}

const restaurantSelect = {
  id: true,
  name: true,
  slug: true,
  zoneId: true,
  latitude: true,
  longitude: true,
  active: true,
  deletedAt: true,
  temporarilyClosed: true,
  closedUntil: true,
  openingHours: true,
  minOrderAmount: true,
  commissionRate: true,
  kind: true,
  onlineOrders: true,
} as const;

const itemSelect = {
  id: true,
  name: true,
  price: true,
  variants: { select: { id: true, name: true, price: true } },
  addons: { where: { available: true }, select: { id: true, name: true, price: true, group: true } },
  options: true,
  requiredGroups: true, choiceLimits: true, unitName: true, minUnits: true,
  stock: true,
} as const;

// Prix du panier livré à ce point (mêmes règles que POST /orders) : erreur lisible si un plat n'existe plus.
export async function quotePlanned(
  prisma: PrismaClient,
  restaurant: { id: string; zoneId: string | null; latitude: number | null; longitude: number | null; minOrderAmount: number },
  drop: { latitude: number; longitude: number },
  items: CartLine[],
) {
  const [settings, zoneId, menuItems] = await Promise.all([
    getSettings(prisma),
    zoneForPoint(prisma, drop),
    prisma.menuItem
      .findMany({ where: { restaurantId: restaurant.id, available: true, onSiteOnly: false, id: { in: items.map((i) => i.menuItemId) } }, select: itemSelect })
      .then((list) => withShopAddons(prisma, restaurant.id, list, items)),
  ]);
  if (!zoneId) throw new PlanError("Ce point de livraison est hors de nos zones");
  const zones = await prisma.zone.findMany({ where: { id: { in: [zoneId, restaurant.zoneId].filter((x): x is string => !!x) } } });
  const zone = zones.find((z) => z.id === zoneId);
  if (!zone || !zone.active) throw new PlanError("Ce point de livraison est hors de nos zones");
  const km = await foodRoadKm({ point: drop }, { point: restaurant, zone: zones.find((z) => z.id === restaurant.zoneId) });
  const fee = foodDeliveryFee(settings, km);
  let priced;
  try {
    priced = priceOrder(items, menuItems, fee);
  } catch (e) {
    throw new PlanError((e as Error).message);
  }
  if (priced.subtotal < restaurant.minOrderAmount) throw new PlanError(`Commande minimum : ${formatFcfa(restaurant.minOrderAmount)} (hors livraison)`);
  return { priced, zone, km, menuItems };
}

export class PlanError extends Error {}

type Plan = {
  id: string;
  customerId: string;
  restaurantId: string;
  items: string;
  customerName: string;
  customerPhone: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  note: string | null;
  paymentMethod: string;
  kind: string;
};

// Commande de repas créée par le serveur (repas planifié, commande groupée) : mêmes règles que POST /orders, sans
// code promo, livrée au point donné, paiement en espèces ou facturée à une entreprise (companyId). Lève PlanError.
export type FoodOrderInput = {
  customerId: string;
  restaurantId: string;
  customerName: string;
  customerPhone: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  note: string | null;
  items: CartLine[];
  label: string;
  companyId?: string | null;
  // Prévenir le client (compte) que la commande est partie au restaurant.
  notifyCustomer?: boolean;
};

export async function placeFoodOrder(prisma: PrismaClient, notifier: Notifier, input: FoodOrderInput, now = new Date()) {
  const restaurant = await prisma.restaurant.findUnique({ where: { id: input.restaurantId }, select: restaurantSelect });
  if (!restaurant || restaurant.deletedAt) throw new PlanError("Ce restaurant n'est plus sur Zedeka");
  if (restaurant.onlineOrders === false) throw new PlanError(ON_SITE_ONLY);
  const open = availability(restaurant, now);
  if (!open.open) throw new PlanError(open.reason ?? "Le restaurant est fermé");
  if (input.latitude === null || input.longitude === null) throw new PlanError("Point de livraison manquant");
  const drop = { latitude: input.latitude, longitude: input.longitude };
  const { priced, zone, km, menuItems } = await quotePlanned(prisma, restaurant, drop, input.items);
  // Facturée à une entreprise : plafond du mois vérifié sur le total réel, livraison comprise (audit du 15 décembre 2026).
  if (input.companyId) {
    const error = await billingError(prisma, input.companyId, input.customerPhone, priced.total, now);
    if (error) throw new PlanError(error);
  }
  let restore: () => Promise<void>;
  try {
    restore = await takeStock(prisma, priced.lines, menuItems);
  } catch (e) {
    if (e instanceof OutOfStock) throw new PlanError(e.message);
    throw e;
  }
  const billed = !!input.companyId;
  const order = await createOrderWithCode(prisma, {
    type: "FOOD",
    customerId: input.customerId,
    fulfillment: "DELIVERY",
    restaurantId: restaurant.id,
    zoneId: zone.id,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    termsAcceptedAt: now,
    address: input.address || "Position sur la carte",
    latitude: drop.latitude,
    longitude: drop.longitude,
    locationSource: "SENDER",
    distanceKm: km,
    note: [input.label, billed ? "Facturée à l'entreprise : rien à encaisser" : null, input.note].filter(Boolean).join(" · ").slice(0, 2000),
    paymentMethod: "CASH",
    companyId: input.companyId ?? null,
    subtotal: priced.subtotal,
    deliveryFee: priced.deliveryFee,
    total: priced.total,
    commission: Math.round((priced.subtotal * effectiveCommissionRate(restaurant.commissionRate)) / 100),
    items: { create: priced.lines },
  }).catch(async (e) => {
    await restore();
    throw e;
  });
  void notifier.push("restaurant", restaurant.id, {
    title: `Nouvelle commande ${order.code}`,
    body: `${formatFcfa(order.subtotal)} · ${input.label}`,
    url: `/restaurant/commandes/${order.id}`,
    tag: `order-${order.id}`,
    alarm: true,
  });
  void staffNewOrder(prisma, notifier, restaurant.id, order, { title: `Commande ${order.code} (${input.label.toLowerCase()})`, body: `${restaurant.name} · ${formatFcfa(order.total)}`, url: `/admin/commandes/${order.id}`, tag: `order-${order.id}` });
  if (input.notifyCustomer)
    void notifier.push("customer", input.customerId, {
      title: `${input.label} : commande ${order.code} envoyée`,
      body: `${restaurant.name} prépare votre repas. Total ${formatFcfa(order.total)}${billed ? ", facturé à votre entreprise" : ", à payer à la livraison"}.`,
      url: `/commande/${order.code}`,
      tag: `order-${order.id}`,
    });
  return order;
}

// Crée la commande d'une livraison planifiée.
export async function placePlannedOrder(prisma: PrismaClient, notifier: Notifier, plan: Plan, deliverAt: Date, now = new Date()) {
  const label = `${plan.kind === "WEEKLY" ? "Formule cantine" : "Repas planifié"} pour ${hhmmOf(deliverAt)}`;
  return placeFoodOrder(
    prisma,
    notifier,
    {
      ...plan,
      items: JSON.parse(plan.items) as CartLine[],
      label: `🕒 ${label}`,
      notifyCustomer: true,
    },
    now,
  );
}

// Tâche de chaque minute : crée les commandes des livraisons qui arrivent dans l'heure (dès l'ouverture du restaurant
// si elle tombe dans cette heure). Audit du 15 décembre 2026 : seuls nextRunAt et lastError sont écrits, et seulement
// sur un plan encore actif, pour ne pas annuler une pause ou une annulation faite pendant la tâche.
export async function runPlannedMeals(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const due = await prisma.plannedMeal.findMany({ where: { status: "ACTIVE", nextRunAt: { lte: new Date(now.getTime() + LEAD_MS) } }, take: 50 });
  for (const plan of due) {
    const deliverAt = plan.nextRunAt!;
    const next = nextDelivery(plan, deliverAt);
    const advance = (lastError?: string | null) =>
      prisma.plannedMeal.updateMany({
        where: { id: plan.id, status: "ACTIVE" },
        data: { nextRunAt: next, ...(next ? {} : { status: "DONE" }), ...(lastError !== undefined ? { lastError } : {}) },
      });
    // Restaurant pas encore ouvert, mais il ouvre à temps : on attend son ouverture.
    if (deliverAt.getTime() - now.getTime() >= LATEST_MS) {
      const restaurant = await prisma.restaurant.findUnique({ where: { id: plan.restaurantId }, select: { active: true, temporarilyClosed: true, closedUntil: true, openingHours: true } }).catch(() => null);
      const sendAt = restaurant ? sendTimeFor(restaurant, deliverAt) : null;
      if (sendAt && sendAt > now) continue;
    }
    // Une seule commande par livraison prévue, même si deux tâches se croisent.
    const claimed = await prisma.plannedMealRun.create({ data: { plannedMealId: plan.id, deliverAt } }).catch(() => null);
    if (!claimed) {
      await advance();
      continue;
    }
    let error: string | null = null;
    if (deliverAt.getTime() - now.getTime() < LATEST_MS) error = "Livraison sautée : trop tard pour préparer le repas";
    else {
      const customer = await prisma.customer.findUnique({ where: { id: plan.customerId }, select: { deletedAt: true } });
      if (!customer || customer.deletedAt) {
        await prisma.plannedMeal.update({ where: { id: plan.id }, data: { status: "CANCELLED", nextRunAt: null } });
        continue;
      }
      try {
        const order = await placePlannedOrder(prisma, notifier, plan, deliverAt, now);
        await prisma.plannedMealRun.update({ where: { id: claimed.id }, data: { orderId: order.id, orderCode: order.code } });
      } catch (e) {
        if (!(e instanceof PlanError)) console.error("repas planifié", plan.id, e);
        error = e instanceof PlanError ? e.message : "Commande impossible pour le moment";
      }
    }
    if (error) {
      await prisma.plannedMealRun.update({ where: { id: claimed.id }, data: { error } });
      void notifier.push("customer", plan.customerId, {
        title: `Repas de ${hhmmOf(deliverAt)} non commandé`,
        body: `${error}.${next ? " Les prochaines livraisons restent prévues." : ""}`,
        url: "/app/repas-planifies",
        tag: `plan-${plan.id}`,
      });
    }
    await advance(error);
  }
}
