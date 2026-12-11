// Carte des restaurants pour le robot WhatsApp (src/whatsappFood.ts) : commerces dont l'équipe a allumé « Commande
// WhatsApp », ouverts maintenant, leurs plats livrables, le prix de la livraison et la création de la commande.
import type { PrismaClient } from "@prisma/client";
import { foodDeliveryFee, zoneForPoint } from "./delivery.js";
import { availability } from "./openingHours.js";
import { optionGroups, requiredGroupsOf } from "./pricing.js";
import { foodRoadKm } from "./roadDistance.js";
import { getSettings } from "./util.js";
import type { LatLng } from "./whatsappBot.js";
import type { CatItem, CatRestaurant, FoodCatalog, PlaceInput, Placed } from "./whatsappFood.js";

// Création de la commande : la route publique POST /api/orders (mêmes contrôles que l'appli : prix, stock, heures
// d'ouverture, minimum, zone). Renvoie le corps JSON de la réponse et son statut.
export type OrderPoster = (body: unknown, phone: string) => Promise<{ status: number; json: Record<string, unknown> }>;

export function whatsappCatalog(prisma: PrismaClient, opts: { postOrder: OrderPoster; frontendOrigin: string }): FoodCatalog {
  return {
    async restaurants(now) {
      const rows = await prisma.restaurant.findMany({
        where: { active: true, deletedAt: null, whatsappEnabled: true },
        orderBy: { name: "asc" },
        select: { id: true, slug: true, name: true, active: true, temporarilyClosed: true, closedUntil: true, openingHours: true, minOrderAmount: true, deliveryTimeMin: true, deliveryTimeMax: true },
      });
      return rows
        .filter((r) => availability(r, now).open)
        .map((r): CatRestaurant => ({ id: r.id, slug: r.slug, name: r.name, minOrder: r.minOrderAmount, delay: `${r.deliveryTimeMin}–${r.deliveryTimeMax} min` }));
    },

    async menu(restaurantId) {
      const [items, everywhere] = await Promise.all([
        prisma.menuItem.findMany({
          where: { restaurantId, available: true, onSiteOnly: false, OR: [{ stock: null }, { stock: { gt: 0 } }] },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: {
            id: true,
            name: true,
            description: true,
            price: true,
            category: true,
            imageUrl: true,
            options: true,
            requiredGroups: true, choiceLimits: true, unitName: true, minUnits: true,
            variants: { orderBy: { sortOrder: "asc" }, select: { id: true, name: true, price: true } },
            addons: { where: { available: true }, orderBy: [{ group: "asc" }, { name: "asc" }], select: { id: true, name: true, price: true, group: true } },
          },
        }),
        prisma.addon.findMany({ where: { restaurantId, available: true, allItems: true }, orderBy: [{ group: "asc" }, { name: "asc" }], select: { id: true, name: true, price: true, group: true } }),
      ]);
      return items.map(
        (i): CatItem => ({
          id: i.id,
          name: i.name,
          description: i.description,
          price: i.price,
          category: i.category || "La carte",
          imageUrl: i.imageUrl && /^https:\/\//.test(i.imageUrl) ? i.imageUrl : null,
          variants: i.variants,
          addons: [...i.addons, ...everywhere.filter((a) => !i.addons.some((o) => o.id === a.id))],
          requiredGroups: requiredGroupsOf(i.requiredGroups),
          options: optionGroups(i.options).map((o) => ({ name: o.name, values: o.values.slice(0, 10) })),
        }),
      );
    },

    // Même calcul que la commande : distance par la route du restaurant au client, tarif repas des réglages.
    async quote(restaurantId, drop: LatLng) {
      const [r, settings] = await Promise.all([
        prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { latitude: true, longitude: true, zone: true } }),
        getSettings(prisma),
      ]);
      const km = await foodRoadKm({ point: drop }, { point: r ?? null, zone: r?.zone ?? undefined });
      return { km, fee: foodDeliveryFee(settings, km) };
    },

    async place(input: PlaceInput): Promise<Placed> {
      const zoneId = (await zoneForPoint(prisma, input.drop).catch(() => null)) ?? undefined;
      const { status, json } = await opts.postOrder(
        {
          acceptTerms: true, // le client a touché « Confirmer » sous le lien des conditions
          restaurantSlug: input.restaurantSlug,
          fulfillment: "DELIVERY",
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          paymentMethod: "CASH",
          latitude: input.drop.latitude,
          longitude: input.drop.longitude,
          ...(zoneId ? { zoneId } : {}),
          address: "Position envoyée sur WhatsApp",
          note: input.note,
          clientKey: `wa${input.customerPhone.replace(/\D/g, "")}${Date.now().toString(36)}`.slice(0, 64),
          items: input.items,
        },
        input.customerPhone,
      );
      const code = typeof json.code === "string" ? json.code : null;
      if (status >= 300 || !code) return { error: typeof json.error === "string" ? json.error : `erreur ${status}` };
      // Commande venue du robot : visible comme telle au back-office.
      await prisma.order.update({ where: { code }, data: { source: "WHATSAPP" } }).catch(() => undefined);
      const total = typeof json.total === "number" ? json.total : 0;
      return { code, total, trackUrl: `${opts.frontendOrigin.replace(/\/$/, "")}/commande/${code}` };
    },
  };
}
