import type { SyncPolicy } from "./scope.js";

// Protocole de synchronisation serveur local ↔ cloud (serveur-local/README.md, « Synchronisation »).
// Deux routes côté cloud, appelées par le serveur local dès qu'Internet répond :
//   POST /api/sync/push : le serveur local envoie ses changements (journal d'envoi, « outbox »), par lots de 100.
//   GET  /api/sync/pull?since=<curseur> : il reçoit les changements du cloud pour son restaurant depuis le curseur.
// Chaque changement porte un identifiant unique : renvoyer un lot déjà reçu ne fait rien (idempotence), comme
// clientKey pour les commandes envoyées hors ligne aujourd'hui.

export type Change = {
  id: string; // identifiant unique du changement (cuid), clé anti-doublon
  model: string;
  rowId: string; // id de la ligne (cuid : créé hors ligne sans risque de collision)
  op: "UPSERT" | "DELETE";
  hlc: string; // horloge du changement (src/sync/hlc.ts)
  data?: Record<string, unknown>; // ligne complète pour UPSERT
  // Commande : événement de statut à la place d'une ligne entière.
  event?: OrderEvent;
};

export type OrderEvent = {
  kind: "STATUS" | "PAID" | "EDIT";
  status?: string;
  by?: string; // nom de la personne
  role?: string; // OWNER, MANAGER, CASHIER, WAITER
  at: string; // heure ISO de l'appareil, affichée seulement ; l'ordre vient de hlc
};

export type PushRequest = {
  boxId: string;
  restaurantId: string;
  schemaVersion: string; // dernière migration appliquée sur le serveur local
  changes: Change[];
};

export type PushResponse = {
  accepted: string[]; // ids des changements appliqués ou déjà reçus
  rejected: { id: string; reason: string }[]; // refusés (ex. champ CLOUD) : le serveur local reprend la valeur du cloud
  hlc: string; // horloge du cloud, pour que le serveur local ne reparte jamais en arrière
};

export type PullResponse = {
  changes: Change[];
  cursor: string; // à renvoyer au prochain pull
  more: boolean; // encore des changements : rappeler tout de suite
  hlc: string;
};

export type BoxStatus = {
  boxId: string;
  online: boolean;
  lastPushAt: string | null;
  lastPullAt: string | null;
  pending: number; // changements pas encore envoyés
  schemaVersion: string;
};

export type ConflictPolicy = SyncPolicy;

export const PUSH_BATCH = 200;
