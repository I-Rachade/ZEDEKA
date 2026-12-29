// Ce que le serveur local d'un restaurant garde chez lui, et qui a le dernier mot sur chaque table (serveur-local/README.md).
//
// - CLOUD : réglé par l'équipe Zedeka (commission, modules, abonnement). Le serveur local le reçoit, ne le modifie pas.
// - SHARED : modifiable des deux côtés (carte, horaires, tables, équipe). La modification la plus récente gagne, ligne par
//   ligne, à l'horloge HLC (src/sync/hlc.ts).
// - LOCAL : né dans le restaurant (vente comptoir, borne, QR code de table, réservations notées sur place). Le serveur
//   local est la référence ; le cloud en garde la copie pour les rapports, les relevés et la sauvegarde.
// - ORDER : les commandes. Leur statut avance par événements (accepter, prête, servie, annulée), fusionnés par
//   mergeOrderStatus (src/sync/merge.ts) : une commande ne recule jamais, et une annulation n'efface pas une commande
//   déjà remise ou servie.

export type SyncPolicy = "CLOUD" | "SHARED" | "LOCAL" | "ORDER";

export type SyncedModel = {
  model: string; // nom du modèle Prisma
  policy: SyncPolicy;
  // Colonne qui rattache la ligne au restaurant (filtre du lot envoyé au serveur local).
  scope: "id" | "restaurantId" | "via";
  note?: string;
};

// Première vague (phase 1 du plan) : tout ce qu'il faut pour servir en salle et au comptoir sans Internet.
export const SYNCED_MODELS: readonly SyncedModel[] = [
  { model: "Restaurant", policy: "SHARED", scope: "id", note: "commission, modules et abonnement restent CLOUD (CLOUD_ONLY_RESTAURANT_FIELDS)" },
  { model: "RestaurantStaff", policy: "SHARED", scope: "restaurantId", note: "empreintes de mot de passe, jamais les mots de passe" },
  { model: "MenuItem", policy: "SHARED", scope: "restaurantId" },
  { model: "MenuVariant", policy: "SHARED", scope: "via", note: "par MenuItem" },
  { model: "Addon", policy: "SHARED", scope: "restaurantId" },
  { model: "TableZone", policy: "SHARED", scope: "restaurantId" },
  { model: "TableZoneItem", policy: "SHARED", scope: "via", note: "par TableZone" },
  { model: "RestaurantTable", policy: "SHARED", scope: "restaurantId" },
  { model: "Order", policy: "ORDER", scope: "restaurantId" },
  { model: "OrderItem", policy: "ORDER", scope: "via", note: "par Order, jamais modifié seul" },
  { model: "OrderEdit", policy: "LOCAL", scope: "via", note: "par Order" },
  { model: "TableCall", policy: "LOCAL", scope: "restaurantId" },
  { model: "TableReservation", policy: "LOCAL", scope: "restaurantId" },
  { model: "RestaurantFeedback", policy: "LOCAL", scope: "restaurantId" },
  { model: "RestaurantSettlement", policy: "CLOUD", scope: "restaurantId" },
  { model: "RestaurantDeposit", policy: "CLOUD", scope: "restaurantId" },
] as const;

// Champs de Restaurant que seul le cloud écrit, même si la ligne est SHARED.
export const CLOUD_ONLY_RESTAURANT_FIELDS = [
  "commissionRate",
  "subscriptionFee",
  "plan",
  "active",
  "kioskEnabled",
  "counterEnabled",
  "reservationsEnabled",
  "feedbackEnabled",
  "whatsappEnabled",
  "reelsEnabled",
  "liveFeeMode",
  "liveCommissionRate",
  "liveMonthlyFee",
] as const;

export function policyOf(model: string): SyncPolicy | null {
  return SYNCED_MODELS.find((m) => m.model === model)?.policy ?? null;
}
