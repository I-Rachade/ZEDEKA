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

// Propriétaire d'un serveur local : un restaurant (boutiques comprises : ce sont des Restaurant de type SHOP) ou un
// marchand. Chaque table synchronisée appartient à l'un des deux ; les tables communes (zones) vont aux restaurants.
export type OwnerKind = "restaurant" | "merchant";

// À qui appartient une ligne : colonne du propriétaire, ligne parente qui la porte, ou personne (table commune).
export type Owner = { column: string } | { parent: string; fk: string; parentColumn: string } | null;

export type SyncedModel = {
  model: string; // nom du modèle Prisma (= nom de la table)
  policy: SyncPolicy;
  kind: OwnerKind;
  owner: Owner;
};

// Ordre = ordre d'application (parents avant enfants).
export const SYNCED_MODELS: readonly SyncedModel[] = [
  { model: "Zone", policy: "CLOUD", kind: "restaurant", owner: null },
  { model: "Restaurant", policy: "SHARED", kind: "restaurant", owner: { column: "id" } },
  { model: "RestaurantStaff", policy: "SHARED", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "MenuItem", policy: "SHARED", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "MenuVariant", policy: "SHARED", kind: "restaurant", owner: { parent: "MenuItem", fk: "menuItemId", parentColumn: "restaurantId" } },
  { model: "Addon", policy: "SHARED", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "TableZone", policy: "SHARED", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "TableZoneItem", policy: "SHARED", kind: "restaurant", owner: { parent: "TableZone", fk: "zoneId", parentColumn: "restaurantId" } },
  { model: "RestaurantTable", policy: "SHARED", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "Order", policy: "ORDER", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "OrderItem", policy: "ORDER", kind: "restaurant", owner: { parent: "Order", fk: "orderId", parentColumn: "restaurantId" } },
  { model: "OrderEdit", policy: "LOCAL", kind: "restaurant", owner: { parent: "Order", fk: "orderId", parentColumn: "restaurantId" } },
  { model: "TableCall", policy: "LOCAL", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "TableReservation", policy: "LOCAL", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "RestaurantFeedback", policy: "LOCAL", kind: "restaurant", owner: { column: "restaurantId" } },
  // Mouvements de stock : jamais modifiés, seulement ajoutés ; chacun déplace le stock du plat des deux côtés.
  { model: "MenuStockMove", policy: "LOCAL", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "Ingredient", policy: "SHARED", kind: "restaurant", owner: { column: "restaurantId" } },
  { model: "IngredientMove", policy: "LOCAL", kind: "restaurant", owner: { column: "restaurantId" } },
] as const;

// Expression SQL du propriétaire d'une ligne, sur NEW ou OLD (déclencheurs) ; null pour une table commune.
export function ownerOf(m: SyncedModel, row: "NEW" | "OLD"): string | null {
  if (!m.owner) return null;
  if ("column" in m.owner) return `${row}."${m.owner.column}"`;
  return `(SELECT "${m.owner.parentColumn}" FROM "${m.owner.parent}" WHERE "id" = ${row}."${m.owner.fk}")`;
}

// Condition SQL des lignes d'un propriétaire (paramètre ? = son id), pour le premier téléchargement.
export function ownerWhere(m: SyncedModel): string | null {
  if (!m.owner) return null;
  if ("column" in m.owner) return `"${m.owner.column}" = ?`;
  return `"${m.owner.fk}" IN (SELECT "id" FROM "${m.owner.parent}" WHERE "${m.owner.parentColumn}" = ?)`;
}

// Tables d'un serveur local selon son propriétaire.
export const modelsFor = (kind: OwnerKind) => SYNCED_MODELS.filter((m) => m.kind === kind);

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
  "stockEnabled",
  "kitchenStockEnabled",
  "liveFeeMode",
  "liveCommissionRate",
  "liveMonthlyFee",
] as const;

// Quantités qui ne voyagent jamais avec la ligne : chaque côté les fait bouger par les mouvements reçus (effectOf),
// pour qu'une vente faite ici et une autre faite en ligne pendant une coupure comptent toutes les deux.
export const DELTA_FIELDS: Readonly<Record<string, readonly string[]>> = { MenuItem: ["stock"], Ingredient: ["quantity"] };

// Champs qu'un serveur local ne peut pas changer dans le cloud, même sur une ligne SHARED.
export const CLOUD_ONLY_FIELDS: Readonly<Record<string, readonly string[]>> = { Restaurant: CLOUD_ONLY_RESTAURANT_FIELDS };

export function modelOf(model: string): SyncedModel | null {
  return SYNCED_MODELS.find((m) => m.model === model) ?? null;
}

export function policyOf(model: string): SyncPolicy | null {
  return modelOf(model)?.policy ?? null;
}

export const applyRank = (model: string) => SYNCED_MODELS.findIndex((m) => m.model === model);
