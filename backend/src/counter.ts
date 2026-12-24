import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { PARCEL_ZONE_ID, zoneForPoint } from "./delivery.js";
import { withShopAddons } from "./menuRelations.js";
import { priceOrder } from "./pricing.js";
import { OutOfStock, takeStock } from "./stock.js";
import { CLIENT_KEY_PATTERN, ClientKeyTakenError, createOrderOnceByKey, createOrderWithCode, firstError } from "./util.js";
import type { RestaurantActor } from "./restaurantTeam.js";

// Caisse comptoir : la caissière (ou le gérant) saisit la commande d'un client présent au restaurant, sur place (avec
// ou sans numéro de table) ou à emporter. La commande part tout de suite en cuisine, déjà acceptée, et peut être
// encaissée dans le même geste. En boutique, la vente est prête tout de suite (bouton « Remis » ensuite). Comme pour la borne et le QR code de table : ni livreur, ni frais, ni commission ; le
// restaurant garde l'argent (paiement noté en espèces au comptoir, src/orderFlow.ts owedSubtotal).

export const COUNTER_PREP_MINUTES = 15;

const counterInput = z.object({
  mode: z.enum(["SUR_PLACE", "A_EMPORTER"]),
  tableNumber: z.number().int().min(1).max(999).optional(),
  customerName: z.string().trim().max(80).default(""),
  note: z.string().trim().max(300).optional(),
  // Encaissé maintenant au comptoir, ou plus tard (bouton « Encaisser » de la caisse).
  paid: z.boolean().default(false),
  prepMinutes: z.number().int().min(1).max(180).default(COUNTER_PREP_MINUTES),
  // Anti-doublon : même clé pour tous les essais d'une vente (appui deux fois, réponse perdue).
  clientKey: z.string().regex(CLIENT_KEY_PATTERN).optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().min(1),
        quantity: z.number().int().min(1).max(50),
        variantId: z.string().optional(),
        addonIds: z.array(z.string()).max(20).optional(),
        units: z.number().int().min(1).max(50).optional(), // plat à composer : nombre de pièces (ex. 3 boules)
        choices: z.array(z.string().max(60)).max(10).optional(),
        note: z.string().trim().max(140).optional(),
      }),
    )
    .min(1, "Le panier est vide")
    .max(50, "Panier trop grand"),
});
export type CounterInput = z.infer<typeof counterInput>;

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

// Nom et adresse affichés d'une commande du comptoir.
export function counterLabels(input: Pick<CounterInput, "mode" | "tableNumber" | "customerName">, restaurantName: string) {
  const where = input.tableNumber ? `table ${input.tableNumber}` : input.mode === "SUR_PLACE" ? "sur place" : "à emporter";
  return {
    customerName: input.customerName.length >= 2 ? input.customerName : `Comptoir, ${where}`,
    address: input.tableNumber ? `Sur place, table ${input.tableNumber} chez ${restaurantName}` : input.mode === "SUR_PLACE" ? `Comptoir, sur place chez ${restaurantName}` : `Comptoir, à emporter chez ${restaurantName}`,
  };
}

export class CounterError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function createCounterOrder(prisma: PrismaClient, restaurantId: string, actor: RestaurantActor, input: CounterInput, now = new Date()) {
  // Vente déjà reçue (second appui, réponse perdue) : renvoyée telle quelle, sans reprendre le stock.
  const sent = input.clientKey ? await prisma.order.findFirst({ where: { clientKey: input.clientKey, restaurantId } }) : null;
  if (sent) return sent;
  const restaurant = await prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { id: true, name: true, kind: true, zoneId: true, latitude: true, longitude: true } });
  if (!restaurant) throw new CounterError(404, "Restaurant introuvable");
  // Boutique : l'article est déjà en main, la vente est prête à remettre (pas de cuisine).
  const shop = restaurant.kind === "SHOP";
  const menuItems = await withShopAddons(
    prisma,
    restaurant.id,
    await prisma.menuItem.findMany({ where: { restaurantId: restaurant.id, available: true, id: { in: input.items.map((i) => i.menuItemId) } }, select: itemSelect }),
    input.items,
  );
  let priced;
  try {
    priced = priceOrder(input.items, menuItems, 0);
  } catch (e) {
    throw new CounterError(400, (e as Error).message);
  }
  // Zone pour les statistiques : celle du restaurant, sinon la plus proche de lui, sinon une zone existante.
  const own = restaurant.zoneId ? await prisma.zone.findUnique({ where: { id: restaurant.zoneId } }) : null;
  const near = !own && restaurant.latitude !== null && restaurant.longitude !== null ? await zoneForPoint(prisma, { latitude: restaurant.latitude, longitude: restaurant.longitude }) : null;
  const zone = own ?? (near && (await prisma.zone.findUnique({ where: { id: near } }))) ?? (await prisma.zone.findFirst({ where: { active: true, id: { not: PARCEL_ZONE_ID } } }));
  if (!zone) throw new CounterError(400, "Aucune zone configurée : demandez à Zedeka");

  let restore: () => Promise<void>;
  try {
    restore = await takeStock(prisma, priced.lines, menuItems);
  } catch (e) {
    if (e instanceof OutOfStock) throw new CounterError(409, e.message);
    throw e;
  }
  const labels = counterLabels(input, restaurant.name);
  const create = () => createOrderWithCode(prisma, {
    type: "FOOD",
    source: "COUNTER",
    fulfillment: "PICKUP",
    restaurantId: restaurant.id,
    zoneId: zone.id,
    customerName: labels.customerName,
    customerPhone: "",
    address: labels.address,
    tableNumber: input.tableNumber ?? null,
    note: input.note || null,
    paymentMethod: "CASH",
    paymentStatus: input.paid ? "PAID" : "UNPAID",
    counterPaidBy: input.paid ? actor.name : null,
    counterPaidAt: input.paid ? now : null,
    subtotal: priced.subtotal,
    deliveryFee: 0,
    total: priced.total,
    commission: 0,
    // Déjà acceptée : la commande part en cuisine ; en boutique, elle est prête à remettre au client.
    status: shop ? "READY" : "PREPARING",
    confirmedAt: now,
    preparingAt: now,
    readyAt: shop ? now : null,
    prepMinutes: input.prepMinutes,
    confirmedBy: actor.name,
    confirmedByRole: actor.role,
    items: { create: priced.lines },
    clientKey: input.clientKey ?? null,
  }).catch(async (e) => {
    await restore();
    throw e;
  });
  try {
    return (await createOrderOnceByKey(prisma, input.clientKey, { restaurantId }, create)).order;
  } catch (e) {
    if (e instanceof ClientKeyTakenError) throw new CounterError(e.status, e.message);
    throw e;
  }
}

// POST /api/restaurant/counter-orders (toute l'équipe, caissière comprise).
export function counterRouter(
  prisma: PrismaClient,
  me: (res: Response) => string,
  actorOf: (res: Response) => RestaurantActor,
  present: (orderId: string) => Promise<unknown>,
) {
  const router = Router();
  router.post("/", async (req, res) => {
    const parsed = counterInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    try {
      const order = await createCounterOrder(prisma, me(res), actorOf(res), parsed.data);
      res.status(201).json(await present(order.id));
    } catch (e) {
      if (e instanceof CounterError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });
  return router;
}
