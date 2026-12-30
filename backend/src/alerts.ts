import type { PrismaClient } from "@prisma/client";
import type { Notifier, PushPayload } from "./notify.js";
import { formatFcfa } from "./pricing.js";
import { notifyCustomer } from "./customerNotify.js";
import { afterCancelled, statusUpdate } from "./orderFlow.js";
import { notStamped, stampOnce, type TrackStamp } from "./orderTrack.js";
import { getSettings } from "./util.js";
import { canSignIn, openSpaceSms } from "./restaurantReach.js";

// Commandes restées sans réponse : l'admin est prévenu (push) et le partenaire relancé par SMS. Une commande déjà
// signalée à son arrivée (commerce non joignable, src/restaurantReach.ts) a déjà alertedAdminAt : pas de 2e alarme.
// Alarme renforcée (30 décembre 2026, étude « plan 2027 » partie 3.2, une commande perdue faute de réponse) : à 3 min,
// l'appli du restaurant sonne comme un appel entrant (sonnerie du téléphone en boucle, écran d'appel même verrouillé),
// sans service payant ; à 6 min, elle sonne une 2e fois et l'équipe reçoit le numéro du gérant à appeler.
export const RESTAURANT_ALERT_MS = 3 * 60_000;
export const RESTAURANT_RECALL_MS = 6 * 60_000;
// Une commande plus vieille ne sonne plus : elle sera annulée (pendingAutoCancelMinutes) ou traitée par l'équipe.
const RECALL_WINDOW_MS = 15 * 60_000;
// Durée de la sonnerie chez le restaurant (l'appli Android s'arrête au plus tard à 60 s).
export const LATE_RING_MS = 45_000;

type LateOrder = { id: string; code: string };
const lateCallTag = (o: Pick<LateOrder, "id">) => `late-call-${o.id}`;

// Appel « commande sans réponse » vers les appareils du restaurant. Touché : ouvre la commande à accepter.
export function lateCallPayload(o: LateOrder & { total: number }, minutes: number, now = new Date()): PushPayload {
  return {
    title: `Commande ${o.code} sans réponse`,
    body: `Elle attend depuis ${minutes} min (${formatFcfa(o.total)}). Touchez pour l'accepter.`,
    url: `/restaurant/commandes/${o.id}`,
    tag: lateCallTag(o),
    alarm: true,
    expiresIn: LATE_RING_MS / 1000,
    call: "ring",
    until: now.getTime() + LATE_RING_MS,
  };
}

// Le restaurant a répondu (ou la commande est annulée) : la sonnerie s'arrête sur ses autres appareils. Seulement
// pour une commande qui a pu sonner (alertedAdminAt noté).
export function endLateCall(notifier: Notifier, restaurantId: string | null, o: LateOrder & { alertedAdminAt: Date | null }, accepted: boolean) {
  if (!restaurantId || !o.alertedAdminAt) return;
  void notifier
    .push("restaurant", restaurantId, {
      title: accepted ? `Commande ${o.code} acceptée` : `Commande ${o.code} annulée`,
      body: accepted ? "Réponse reçue." : "Plus besoin de répondre.",
      url: `/restaurant/commandes/${o.id}`,
      tag: lateCallTag(o),
      expiresIn: 120,
      call: "end",
    })
    .catch(() => 0);
}

const lateSelect = {
  id: true,
  code: true,
  total: true,
  restaurantId: true,
  restaurant: { select: { name: true, phone: true, ownerEmail: true, ownerPasswordHash: true, pinHash: true, staff: { where: { active: true }, select: { id: true } } } },
} as const;

export async function escalateUnanswered(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const orders = await prisma.order.findMany({
    where: { type: "FOOD", status: "PENDING", alertedAdminAt: null, createdAt: { lt: new Date(now.getTime() - RESTAURANT_ALERT_MS) } },
    select: lateSelect,
  });
  for (const o of orders) {
    // Marquée d'abord : une seule alerte même si deux boucles tournent en même temps.
    const { count } = await prisma.order.updateMany({ where: { id: o.id, alertedAdminAt: null }, data: { alertedAdminAt: now } });
    if (!count) continue;
    // Sans accès (retiré depuis la commande) : pas de SMS « ouvrez votre espace » ni d'appel, l'équipe doit appeler.
    const access = !!o.restaurant && canSignIn(o.restaurant);
    if (o.restaurantId && access) void notifier.push("restaurant", o.restaurantId, lateCallPayload(o, 3, now)).catch(() => 0);
    await notifier.staff("ORDERS", {
      title: `Sans réponse : ${o.code}`,
      body: `${o.restaurant?.name ?? "Restaurant"} n'a pas accepté depuis 3 min${o.restaurant && !access ? ` (pas d'accès à l'appli : appelez le ${o.restaurant.phone})` : access ? " (son appli sonne comme un appel)" : ""} · ${formatFcfa(o.total)}`,
      url: `/admin/commandes/${o.id}`,
      tag: `late-${o.id}`,
      alarm: true,
    });
    if (o.restaurant && access) await notifier.sms(o.restaurant.phone, openSpaceSms(o.code, true));
  }
  const recalled = await recallUnanswered(prisma, notifier, now);
  return { orders: orders.length, recalled };
}

// Toujours sans réponse à 6 min : 2e appel vers l'appli du restaurant, et l'équipe reçoit le numéro du gérant pour
// l'appeler elle-même. Une seule fois par commande (recalledAt).
export async function recallUnanswered(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const orders = await prisma.order.findMany({
    where: {
      type: "FOOD",
      status: "PENDING",
      restaurantId: { not: null },
      createdAt: { lt: new Date(now.getTime() - RESTAURANT_RECALL_MS), gte: new Date(now.getTime() - RECALL_WINDOW_MS) },
      ...notStamped("recalledAt"),
    },
    select: lateSelect,
    take: 50,
  });
  let recalled = 0;
  for (const o of orders) {
    if (!(await stampOnce(prisma, o.id, "recalledAt", now))) continue;
    recalled++;
    const access = !!o.restaurant && canSignIn(o.restaurant);
    if (o.restaurantId && access) void notifier.push("restaurant", o.restaurantId, lateCallPayload(o, 6, now)).catch(() => 0);
    await notifier.staff("ORDERS", {
      title: `Toujours sans réponse : ${o.code}`,
      body: `${o.restaurant?.name ?? "Restaurant"} n'a pas accepté depuis 6 min${access ? " malgré 2 appels dans l'appli" : ""}. Appelez le gérant au ${o.restaurant?.phone ?? "numéro non renseigné"} · ${formatFcfa(o.total)}`,
      url: `/admin/commandes/${o.id}`,
      tag: `late-${o.id}`,
      alarm: true,
    });
  }
  return recalled;
}

// --- Commandes bloquées (audit du 15 décembre 2026) ---
// Avant, seule une commande PENDING depuis 3 min alertait l'équipe. Chaque blocage ci-dessous alerte une seule fois
// par commande (heure notée dans OrderTrack par une écriture conditionnelle, comme alertedAdminAt). Délais en
// minutes dans les Réglages :
// - en préparation au-delà du temps annoncé plus stuckPrepGraceMinutes (sans temps annoncé : DEFAULT_PREP_MINUTES) ;
// - prête, à livrer, sans livreur depuis stuckReadyMinutes ;
// - récupérée et pas remise depuis stuckHandoverMinutes ;
// - jamais acceptée par le restaurant après pendingAutoCancelMinutes : annulée sans frais, client prévenu, stock
//   rendu, propositions retirées.
export const DEFAULT_PREP_MINUTES = 30;
export const AUTO_CANCEL_REASON = "Le restaurant n'a pas répondu";

export type StuckSettings = { stuckPrepGraceMinutes: number; stuckReadyMinutes: number; stuckHandoverMinutes: number; pendingAutoCancelMinutes: number };

// Préparation en retard ? Départ : début de la préparation, sinon l'acceptation.
export function prepLate(o: { preparingAt: Date | null; confirmedAt: Date | null; prepMinutes: number | null }, graceMinutes: number, now = new Date()): boolean {
  const start = o.preparingAt ?? o.confirmedAt;
  if (!start) return false;
  return now.getTime() - start.getTime() > ((o.prepMinutes ?? DEFAULT_PREP_MINUTES) + graceMinutes) * 60_000;
}

const minutesAgo = (now: Date, m: number) => new Date(now.getTime() - m * 60_000);

export async function watchStuckOrders(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const s = await getSettings(prisma);
  const counts = { prep: 0, ready: 0, handover: 0, cancelled: 0 };
  const alert = async (o: { id: string; code: string }, field: TrackStamp, title: string, body: string) => {
    if (!(await stampOnce(prisma, o.id, field, now))) return false;
    await notifier.staff("ORDERS", { title: `${title} : ${o.code}`, body, url: `/admin/commandes/${o.id}`, tag: `stuck-${field}-${o.id}`, alarm: true });
    return true;
  };

  // En cuisine trop longtemps (acceptée ou en préparation). Le plus court temps possible filtre déjà en base.
  if (s.stuckPrepGraceMinutes > 0) {
    const cooking = await prisma.order.findMany({
      where: {
        status: { in: ["CONFIRMED", "PREPARING"] },
        AND: [notStamped("alertedPrepAt"), { OR: [{ preparingAt: { lt: minutesAgo(now, s.stuckPrepGraceMinutes) } }, { preparingAt: null, confirmedAt: { lt: minutesAgo(now, s.stuckPrepGraceMinutes) } }] }],
      },
      select: { id: true, code: true, preparingAt: true, confirmedAt: true, prepMinutes: true, restaurant: { select: { name: true } } },
      take: 100,
    });
    for (const o of cooking) {
      if (!prepLate(o, s.stuckPrepGraceMinutes, now)) continue;
      if (await alert(o, "alertedPrepAt", "Préparation en retard", `${o.restaurant?.name ?? "Restaurant"} dépasse le temps annoncé (${o.prepMinutes ?? DEFAULT_PREP_MINUTES} min) de plus de ${s.stuckPrepGraceMinutes} min.`)) counts.prep++;
    }
  }

  // Prête, à livrer, sans livreur.
  if (s.stuckReadyMinutes > 0) {
    const waiting = await prisma.order.findMany({
      where: { status: "READY", fulfillment: "DELIVERY", driverId: null, readyAt: { lt: minutesAgo(now, s.stuckReadyMinutes) }, ...notStamped("alertedNoDriverAt") },
      select: { id: true, code: true, restaurant: { select: { name: true } } },
      take: 100,
    });
    for (const o of waiting) {
      if (await alert(o, "alertedNoDriverAt", "Prête sans livreur", `${o.restaurant?.name ?? "Commande"} : prête depuis plus de ${s.stuckReadyMinutes} min, aucun livreur. À affecter.`)) counts.ready++;
    }
  }

  // Récupérée et pas remise.
  if (s.stuckHandoverMinutes > 0) {
    const riding = await prisma.order.findMany({
      where: { status: "PICKED_UP", handedOverAt: null, pickedUpAt: { lt: minutesAgo(now, s.stuckHandoverMinutes) }, ...notStamped("alertedHandoverAt") },
      select: { id: true, code: true, driver: { select: { name: true } } },
      take: 100,
    });
    for (const o of riding) {
      if (await alert(o, "alertedHandoverAt", "Livraison trop longue", `${o.driver?.name ?? "Le livreur"} a récupéré la commande il y a plus de ${s.stuckHandoverMinutes} min, pas encore remise. Appelez-le.`)) counts.handover++;
    }
  }

  if (s.pendingAutoCancelMinutes > 0) counts.cancelled = await cancelUnanswered(prisma, notifier, s, now);
  return counts;
}

// Repas jamais accepté par le restaurant : annulé sans frais (le client n'y est pour rien). Retrait programmé
// encore loin : laissé tel quel.
export async function cancelUnanswered(prisma: PrismaClient, notifier: Notifier, s: StuckSettings, now = new Date()) {
  const orders = await prisma.order.findMany({
    where: {
      type: "FOOD",
      status: "PENDING",
      restaurantId: { not: null },
      createdAt: { lt: minutesAgo(now, s.pendingAutoCancelMinutes) },
      OR: [{ pickupAt: null }, { pickupAt: { lt: now } }],
    },
    take: 50,
  });
  let cancelled = 0;
  for (const current of orders) {
    const update = await statusUpdate(prisma, current, "CANCELLED", { reason: AUTO_CANCEL_REASON, byRestaurant: true });
    update.cancellationFee = 0;
    // Écrite seulement si la commande attend toujours : acceptée au dernier moment, elle continue.
    const { count } = await prisma.order.updateMany({ where: { id: current.id, status: "PENDING" }, data: update as never });
    if (!count) continue;
    cancelled++;
    await afterCancelled(prisma, current.id, now, notifier);
    notifyCustomer(notifier, { ...current, cancellationReason: AUTO_CANCEL_REASON }, "CANCELLED");
    if (current.restaurantId) {
      void notifier
        .push("restaurant", current.restaurantId, { title: `Commande ${current.code} annulée`, body: `Sans réponse depuis ${s.pendingAutoCancelMinutes} min : annulée automatiquement.`, url: `/restaurant/commandes/${current.id}`, tag: `order-${current.id}` })
        .catch(() => {});
    }
    await notifier.staff("ORDERS", {
      title: `Annulée sans réponse : ${current.code}`,
      body: `Le restaurant n'a pas accepté en ${s.pendingAutoCancelMinutes} min.${current.paymentStatus === "PAID" ? " Déjà payée : remboursement à faire." : ""}`,
      url: `/admin/commandes/${current.id}`,
      tag: `late-${current.id}`,
      alarm: current.paymentStatus === "PAID",
    });
  }
  return cancelled;
}
