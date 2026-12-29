import { compareHlc } from "./hlc.js";
import { CLOUD_ONLY_RESTAURANT_FIELDS } from "./scope.js";

// Règles de fusion quand le serveur local et le cloud ont modifié la même chose pendant une coupure.

// Ordre de progression d'une commande. Une commande ne recule jamais : « prête » reçue après « en préparation »
// reste « prête », même si l'événement « en préparation » arrive plus tard (réseau rétabli dans le désordre).
const RANK: Record<string, number> = { PENDING: 0, CONFIRMED: 1, PREPARING: 2, READY: 3, PICKED_UP: 4, DELIVERED: 5 };

export type StatusEvent = { status: string; hlc: string };

// Statut final d'une commande à partir des événements reçus des deux côtés.
// - Le statut le plus avancé gagne.
// - CANCELLED gagne tant que la commande n'a pas été remise (PICKED_UP) ni livrée ou servie (DELIVERED) : on ne peut pas
//   annuler un repas déjà parti. Une annulation arrivée trop tard est signalée pour que le gérant tranche (remboursement).
export function mergeOrderStatus(events: StatusEvent[]): { status: string; lateCancel: boolean } {
  if (!events.length) throw new Error("Aucun événement de statut");
  const sorted = [...events].sort((a, b) => compareHlc(a.hlc, b.hlc));
  let best = "PENDING";
  let cancelled = false;
  for (const e of sorted) {
    if (e.status === "CANCELLED") cancelled = true;
    else if ((RANK[e.status] ?? -1) > (RANK[best] ?? -1)) best = e.status;
  }
  const gone = (RANK[best] ?? 0) >= RANK.PICKED_UP;
  if (cancelled && !gone) return { status: "CANCELLED", lateCancel: false };
  return { status: best, lateCancel: cancelled && gone };
}

export type Versioned = { hlc: string; data: Record<string, unknown> };

// Ligne SHARED : la version la plus récente (HLC) gagne. À égalité parfaite (impossible en pratique, l'HLC porte le
// nœud), le cloud gagne.
export function mergeShared(local: Versioned, cloud: Versioned): Versioned {
  return compareHlc(local.hlc, cloud.hlc) > 0 ? local : cloud;
}

// Restaurant : SHARED, sauf les champs que seule l'équipe Zedeka règle (commission, modules…) qui viennent toujours
// du cloud.
export function mergeRestaurant(local: Versioned, cloud: Versioned): Versioned {
  const winner = mergeShared(local, cloud);
  const data = { ...winner.data };
  for (const f of CLOUD_ONLY_RESTAURANT_FIELDS) if (f in cloud.data) data[f] = cloud.data[f];
  return { hlc: winner.hlc, data };
}

type Row = Record<string, unknown>;
const STAMPS = ["confirmedAt", "preparingAt", "readyAt", "pickedUpAt", "deliveredAt", "cancelledAt", "handedOverAt"] as const;

// Commande modifiée des deux côtés pendant une coupure (ligne brute de la table "Order", côté cloud et côté serveur
// local). La ligne de base est la plus récente (heure du changement) ; puis :
// - statut : le plus avancé gagne ; l'annulation gagne tant que le repas n'est pas parti (mergeOrderStatus) ;
// - heures d'étape (acceptée, prête…) : on garde celle qui existe, la plus ancienne si les deux existent ;
// - encaissement : une commande payée d'un côté reste payée, avec qui a encaissé et quand.
export function mergeOrderRow(cloud: Row, local: Row, localIsNewer: boolean): { row: Row; lateCancel: boolean } {
  const row: Row = { ...(localIsNewer ? cloud : local), ...(localIsNewer ? local : cloud) };
  const merged = mergeOrderStatus([
    { status: String(cloud.status ?? "PENDING"), hlc: "0" },
    { status: String(local.status ?? "PENDING"), hlc: "0" },
  ]);
  row.status = merged.status;
  for (const f of STAMPS) {
    const a = cloud[f] ?? null;
    const b = local[f] ?? null;
    row[f] = a === null ? b : b === null ? a : new Date(String(a)).getTime() <= new Date(String(b)).getTime() ? a : b;
  }
  // Annulation arrivée trop tard : la commande reste servie ; lateCancel prévient le gérant (remboursement à voir).
  if (merged.status !== "CANCELLED") row.cancelledAt = null;
  const paid = [cloud, local].find((r) => r.paymentStatus === "PAID");
  if (paid) {
    row.paymentStatus = "PAID";
    row.counterPaidBy = paid.counterPaidBy ?? row.counterPaidBy ?? null;
    row.counterPaidAt = paid.counterPaidAt ?? row.counterPaidAt ?? null;
  }
  return { row, lateCancel: merged.lateCancel };
}
