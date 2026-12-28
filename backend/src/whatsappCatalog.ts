// Carte des restaurants pour le robot WhatsApp (src/whatsappFood.ts) : commerces dont l'équipe a allumé « Commande
// WhatsApp », ouverts maintenant, leurs plats livrables, le prix de la livraison et la création de la commande.
import type { PrismaClient } from "@prisma/client";
import { foodDeliveryFee, zoneForPoint } from "./delivery.js";
import { availability } from "./openingHours.js";
import { choiceLimitsOf, optionGroups, requiredGroupsOf } from "./pricing.js";
import { foodRoadKm } from "./roadDistance.js";
import { getSettings } from "./util.js";
import type { LatLng } from "./whatsappBot.js";
import type { CatItem, CatRestaurant, FoodCatalog, PlaceInput, Placed } from "./whatsappFood.js";
import type { DeliveryCatalog, ParcelInput, RideInput } from "./whatsappBot.js";
import { normalizePhone } from "./customer.js";
import { distanceKm, parcelDeliveryFee } from "./delivery.js";
import { quarterName } from "./places.js";
import type { Notifier } from "./notify.js";
import { parcelRoadKm } from "./roadDistance.js";
import { quoteTrip, type RoutingConfig } from "./routes/zedApp.js";
import { advanceRide, RIDE_OPEN, rideCode } from "./zed.js";
import { liveCartByPhoneForBot, liveCartForBot } from "./liveSale.js";
import { merchantIdOf, placeMerchantLive, quoteMerchantLive } from "./liveMerchant.js";

// Création de la commande : une route publique du même Worker (POST /api/orders pour un repas, /api/parcels pour un
// colis), avec les mêmes contrôles que l'appli. Renvoie le corps JSON de la réponse et son statut.
export type OrderPoster = (body: unknown, phone: string, path?: "/api/orders" | "/api/parcels") => Promise<{ status: number; json: Record<string, unknown> }>;

export function whatsappCatalog(prisma: PrismaClient, opts: { postOrder: OrderPoster; frontendOrigin: string; notifier?: Notifier | null }): FoodCatalog {
  return {
    async restaurants(now) {
      const rows = await prisma.restaurant.findMany({
        where: { active: true, deletedAt: null, whatsappEnabled: true, onlineOrders: true },
        orderBy: { name: "asc" },
        select: { id: true, slug: true, name: true, active: true, temporarilyClosed: true, closedUntil: true, openingHours: true, minOrderAmount: true, deliveryTimeMin: true, deliveryTimeMax: true },
      });
      return rows
        .filter((r) => availability(r, now).open)
        .map((r): CatRestaurant => ({ id: r.id, slug: r.slug, name: r.name, minOrder: r.minOrderAmount, delay: `${r.deliveryTimeMin}–${r.deliveryTimeMax} min` }));
    },

    async menu(restaurantId) {
      if (merchantIdOf(restaurantId)) return [];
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
      // Plat à composer (ex. khom en boules) : le robot commande le minimum de pièces, au prix de ce minimum.
      return items.map((i): CatItem => {
        const units = i.unitName?.trim() ? Math.max(i.minUnits ?? 1, 1) : 1;
        return {
          id: i.id,
          name: units > 1 ? `${i.name} (${units} ${i.unitName!.trim()})` : i.name,
          description: i.description,
          price: i.price * units,
          category: i.category || "La carte",
          imageUrl: i.imageUrl && /^https:\/\//.test(i.imageUrl) ? i.imageUrl : null,
          variants: i.variants.map((v) => ({ ...v, price: v.price * units })),
          addons: [...i.addons, ...everywhere.filter((a) => !i.addons.some((o) => o.id === a.id))],
          requiredGroups: requiredGroupsOf(i.requiredGroups),
          // Nombre de choix permis par rubrique (au moins 2 accompagnements…) : le robot le fait respecter, comme la caisse.
          choiceLimits: choiceLimitsOf(i.choiceLimits),
          options: optionGroups(i.options).map((o) => ({ ...o, values: o.values.slice(0, 10) })),
        };
      });
    },

    // Même calcul que la commande : distance par la route du restaurant au client, tarif repas des réglages.
    async quote(restaurantId, drop: LatLng) {
      // Panier du live d'un marchand de colis : livraison depuis son point de ramassage, tarif colis.
      const merchantId = merchantIdOf(restaurantId);
      if (merchantId) return quoteMerchantLive(prisma, merchantId, drop);
      const [r, settings] = await Promise.all([
        prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { latitude: true, longitude: true, zone: true } }),
        getSettings(prisma),
      ]);
      const km = await foodRoadKm({ point: drop }, { point: r ?? null, zone: r?.zone ?? undefined });
      return { km, fee: foodDeliveryFee(settings, km) };
    },

    // Vente en live : panier retrouvé par son code (src/liveSale.ts).
    liveCart: (code, now) => liveCartForBot(prisma, code, now),
    liveCartByPhone: (phone, now) => liveCartByPhoneForBot(prisma, phone, now),

    async place(input: PlaceInput): Promise<Placed> {
      const merchantId = merchantIdOf(input.restaurantSlug);
      if (merchantId) {
        if (!input.liveCode) return { error: "Panier du live introuvable" };
        return placeMerchantLive(prisma, merchantId, { code: input.liveCode, customerName: input.customerName, customerPhone: input.customerPhone, drop: input.drop, note: input.note }, { frontendOrigin: opts.frontendOrigin, notifier: opts.notifier });
      }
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
          // Clé tirée au hasard (audit du 15 décembre 2026) : l'ancienne (numéro + heure) se devinait.
          clientKey: crypto.randomUUID(),
          items: input.items,
          ...(input.liveCode ? { liveCode: input.liveCode } : {}),
        },
        input.customerPhone,
        "/api/orders",
      );
      const code = typeof json.code === "string" ? json.code : null;
      if (status >= 300 || !code) return { error: typeof json.error === "string" ? json.error : `erreur ${status}` };
      // Commande venue du robot : visible comme telle au back-office.
      await prisma.order.update({ where: { code }, data: { source: "WHATSAPP" } }).catch(() => undefined);
      const total = typeof json.total === "number" ? json.total : 0;
      return { code, total, trackUrl: trackUrl(opts.frontendOrigin, code, json.receiptKey) };
    },
  };
}

// Lien de suivi envoyé sur WhatsApp. Commande sans compte : la clé du reçu (receiptKey de /api/orders ou /api/parcels)
// va dans le fragment « #k=… », jamais envoyé au serveur ; la page de suivi la garde sur le téléphone et l'efface de
// l'adresse (audit du 15 décembre 2026 : sans elle, le client WhatsApp ne voyait ni son code de livraison ni le détail).
export function trackUrl(frontendOrigin: string, code: string, receiptKey: unknown): string {
  const base = `${frontendOrigin.replace(/\/$/, "")}/commande/${code}`;
  return typeof receiptKey === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(receiptKey) ? `${base}#k=${receiptKey}` : base;
}

// Colis et courses Zed créés par le robot, sans validation de l'équipe (demande de Rachade, 11 déc. 2026, 20 h 39).
export function whatsappDelivery(
  prisma: PrismaClient,
  opts: { postOrder: OrderPoster; frontendOrigin: string; notifier: Notifier; routing?: RoutingConfig; placeFetcher?: typeof fetch },
): DeliveryCatalog {
  return {
    // Quartier d'OpenStreetMap, sinon notre zone la plus proche (« Agoè (Assiyéyé, Agoè-Nyivé) » → « Agoè »).
    async placeName(p) {
      const name = await quarterName(p, opts.placeFetcher).catch(() => null);
      if (name) return name;
      const zones = await prisma.zone.findMany({ where: { active: true, latitude: { not: null }, longitude: { not: null } }, select: { name: true, latitude: true, longitude: true } });
      let best: { name: string; km: number } | null = null;
      for (const z of zones) {
        const km = distanceKm(p, { latitude: z.latitude!, longitude: z.longitude! });
        if (!best || km < best.km) best = { name: z.name, km };
      }
      return best && best.km <= 8 ? best.name.split(/[(,]/)[0].trim() || null : null;
    },

    async quoteParcel(pickup, drop) {
      const [km, settings] = await Promise.all([parcelRoadKm(pickup, drop), getSettings(prisma)]);
      return { km, fee: parcelDeliveryFee(settings, km) };
    },

    async placeParcel(input: ParcelInput): Promise<Placed> {
      // Petit colis livré en moto, comme le choix par défaut du formulaire de l'appli (3 kg, catégorie « petit »).
      const categories = await prisma.parcelCategory.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
      const category = categories.find((c) => /petit/i.test(c.name)) ?? categories[0];
      if (!category) return { error: "Aucune catégorie de colis active" };
      const { status, json } = await opts.postOrder(
        {
          acceptTerms: true,
          customerName: input.senderName,
          customerPhone: input.senderPhone,
          paymentMethod: "CASH",
          payer: input.payer,
          pickupLatitude: input.pickup.latitude,
          pickupLongitude: input.pickup.longitude,
          pickupAddress: "Position envoyée sur WhatsApp",
          latitude: input.drop.latitude,
          longitude: input.drop.longitude,
          address: "Position envoyée sur WhatsApp",
          recipientName: input.recipientName,
          recipientPhone: input.recipientPhone,
          parcelCategoryId: category.id,
          weightKg: 3,
          parcelSize: "SMALL",
          ...(input.note ? { note: input.note } : {}),
          clientKey: crypto.randomUUID(),
        },
        input.senderPhone,
        "/api/parcels",
      );
      const code = typeof json.code === "string" ? json.code : null;
      if (status >= 300 || !code) return { error: typeof json.error === "string" ? json.error : `erreur ${status}` };
      await prisma.order.update({ where: { code }, data: { source: "WHATSAPP" } }).catch(() => undefined);
      return { code, total: typeof json.total === "number" ? json.total : 0, trackUrl: trackUrl(opts.frontendOrigin, code, json.receiptKey) };
    },

    async quoteRide(from, to) {
      const trip = await quoteTrip(prisma, opts.routing ?? {}, from, to).catch(() => null);
      return trip ? { km: Math.round(trip.distanceM / 100) / 10, fee: trip.price } : null;
    },

    // Même création que la course saisie au bureau (src/routes/adminManual.ts), source WHATSAPP.
    async placeRide(input: RideInput): Promise<Placed> {
      const s = await getSettings(prisma);
      if (!s.zedEnabled) return { error: "Le service Zed n'est pas encore ouvert" };
      const phone = normalizePhone(input.phone);
      if (!phone) return { error: "Numéro du Togo nécessaire pour une course" };
      const existing = await prisma.customer.findUnique({ where: { phone }, select: { id: true, name: true, deletedAt: true } });
      const customer =
        existing && !existing.deletedAt
          ? existing
          : await prisma.customer.create({ data: { phone, name: input.name }, select: { id: true, name: true, deletedAt: true } });
      if (!customer.name) await prisma.customer.update({ where: { id: customer.id }, data: { name: input.name } });
      const open = await prisma.zedRide.findFirst({ where: { customerId: customer.id, status: { in: [...RIDE_OPEN] } }, select: { code: true } });
      if (open) return { error: `Tu as déjà une course en cours (${open.code})` };
      const trip = await quoteTrip(prisma, opts.routing ?? {}, input.from, input.to).catch(() => null);
      let ride = null;
      for (let attempt = 0; !ride; attempt++) {
        try {
          ride = await prisma.zedRide.create({
            data: {
              code: rideCode(),
              customerId: customer.id,
              latitude: input.from.latitude,
              longitude: input.from.longitude,
              landmark: "Position envoyée sur WhatsApp",
              destination: "Position envoyée sur WhatsApp",
              mode: "REQUEST",
              destinationLatitude: input.to.latitude,
              destinationLongitude: input.to.longitude,
              distanceM: trip?.distanceM ?? null,
              quotedPrice: trip?.price ?? null,
              source: "WHATSAPP",
            },
          });
        } catch (e) {
          if (attempt >= 4 || (e as { code?: string }).code !== "P2002") throw e;
        }
      }
      const now = new Date();
      await advanceRide(prisma, opts.notifier, ride.id, now, s);
      void opts.notifier.staff("ORDERS", { title: `Course Zed ${ride.code} (robot WhatsApp)`, body: `${input.name} · ${phone}`, url: "/admin/zed", tag: `zed-${ride.id}` });
      return { code: ride.code, total: trip?.price ?? 0, trackUrl: "" };
    },
  };
}
