// Ce que le serveur local d'un restaurant garde chez lui, et qui a le dernier mot sur chaque table (serveur-local/README.md).
//
// - CLOUD : réglé par l'équipe Zedeka (zones, relevés, versements). Le serveur local le reçoit, ne le modifie pas.
// - SHARED : modifiable des deux côtés (carte, horaires, tables, équipe). La modification la plus récente gagne, ligne par
//   ligne (heure du changement, corrigée du décalage d'horloge du serveur local).
// - LOCAL : né dans le restaurant (appels de table, réservations notées sur place, avis de la tablette). Le serveur
//   local est la référence ; le cloud en garde la copie pour les rapports, les relevés et la sauvegarde.
// - ORDER : les commandes. Fusion par mergeOrderRow (src/sync/merge.ts) : une commande ne recule jamais, une annulation
//   n'efface pas une commande déjà remise ou servie, un encaissement n'est jamais perdu.

export type SyncPolicy = "CLOUD" | "SHARED" | "LOCAL" | "ORDER";

// À qui appartient une ligne : colonne du restaurant, ligne parente qui la porte, ou personne (table commune).
export type Owner = { column: string } | { parent: string; fk: string } | null;

export type SyncedModel = {
  model: string; // nom du modèle Prisma (= nom de la table)
  policy: SyncPolicy;
  owner: Owner;
};

// Ordre = ordre d'application (parents avant enfants).
export const SYNCED_MODELS: readonly SyncedModel[] = [
  { model: "Zone", policy: "CLOUD", owner: null },
  { model: "Restaurant", policy: "SHARED", owner: { column: "id" } },
  { model: "RestaurantStaff", policy: "SHARED", owner: { column: "restaurantId" } },
  { model: "MenuItem", policy: "SHARED", owner: { column: "restaurantId" } },
  { model: "MenuVariant", policy: "SHARED", owner: { parent: "MenuItem", fk: "menuItemId" } },
  { model: "Addon", policy: "SHARED", owner: { column: "restaurantId" } },
  { model: "TableZone", policy: "SHARED", owner: { column: "restaurantId" } },
  { model: "TableZoneItem", policy: "SHARED", owner: { parent: "TableZone", fk: "zoneId" } },
  { model: "RestaurantTable", policy: "SHARED", owner: { column: "restaurantId" } },
  { model: "Order", policy: "ORDER", owner: { column: "restaurantId" } },
  { model: "OrderItem", policy: "ORDER", owner: { parent: "Order", fk: "orderId" } },
  { model: "OrderEdit", policy: "LOCAL", owner: { parent: "Order", fk: "orderId" } },
  { model: "TableCall", policy: "LOCAL", owner: { column: "restaurantId" } },
  { model: "TableReservation", policy: "LOCAL", owner: { column: "restaurantId" } },
  { model: "RestaurantFeedback", policy: "LOCAL", owner: { column: "restaurantId" } },
] as const;

// Expression SQL du restaurant d'une ligne, sur NEW ou OLD (déclencheurs) ; null pour une table commune.
export function restaurantOf(m: SyncedModel, row: "NEW" | "OLD"): string | null {
  if (!m.owner) return null;
  if ("column" in m.owner) return `${row}."${m.owner.column}"`;
  return `(SELECT "restaurantId" FROM "${m.owner.parent}" WHERE "id" = ${row}."${m.owner.fk}")`;
}

// Condition SQL des lignes d'un restaurant (paramètre ? = id du restaurant), pour le premier téléchargement.
export function restaurantWhere(m: SyncedModel): string | null {
  if (!m.owner) return null;
  if ("column" in m.owner) return `"${m.owner.column}" = ?`;
  return `"${m.owner.fk}" IN (SELECT "id" FROM "${m.owner.parent}" WHERE "restaurantId" = ?)`;
}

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

export function modelOf(model: string): SyncedModel | null {
  return SYNCED_MODELS.find((m) => m.model === model) ?? null;
}

export function policyOf(model: string): SyncPolicy | null {
  return modelOf(model)?.policy ?? null;
}

export const applyRank = (model: string) => SYNCED_MODELS.findIndex((m) => m.model === model);
