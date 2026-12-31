import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { normalizePhone } from "./customer.js";
import type { Notifier } from "./notify.js";
import { priceParcel } from "./parcel.js";
import { formatFcfa } from "./pricing.js";
import { HttpError } from "./routes/adminWrite.js";
import { moduleOn, PARCEL_CLOSED } from "./services.js";
import { CLIENT_KEY_PATTERN, ClientKeyTakenError, createOrderOnceByKey, createOrderWithCode, getSettings, phone } from "./util.js";

// Livraison saisie par le livreur (demande de Rachade, 31 déc. 2026) : beaucoup de livraisons arrivent à Zedeka par un
// appel au livreur. Il saisit toute la course dans l'appli (client, départ, arrivée, destinataire, prix) pour qu'elle
// soit dans Zedeka comme une commande colis : déjà à lui, elle suit ensuite les étapes normales (récupéré, livré,
// espèces) et compte dans Commandes, Finances, son argent à remettre et sa commission ou son abonnement.
//
// Prix (choix de Rachade sur la carte du 31 déc.) : celui de la grille, comme dans l'appli client. Le livreur peut le
// changer (prix convenu au téléphone) ; le prix de la grille est alors gardé (OrderTrack.gridFee) et la commande est
// signalée à l'équipe (OrderTrack.driverPriced). Sans les deux positions, pas de prix de grille : le livreur l'écrit.

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

export const driverParcelInput = z
  .object({
    customerName: z.string().trim().min(2, "Nom du client : 2 caractères minimum").max(80),
    customerPhone: phone,
    pickupAddress: z.string().trim().max(300).default(""),
    pickupLatitude: lat.optional(),
    pickupLongitude: lng.optional(),
    address: z.string().trim().max(300).default(""),
    latitude: lat.optional(),
    longitude: lng.optional(),
    recipientName: z.string().trim().min(2, "Nom du destinataire : 2 caractères minimum").max(80),
    recipientPhone: phone,
    payer: z.enum(["SENDER", "RECIPIENT"]).default("SENDER"),
    parcelCategoryId: z.string().min(1).optional(),
    note: z.string().trim().max(300).optional(),
    // Prix convenu au téléphone (FCFA). Absent : prix de la grille.
    price: z.number().int().min(0).max(1_000_000).optional(),
    preview: z.boolean().default(false),
    // Anti-doublon : même clé pour tous les essais d'une saisie (appui deux fois, réponse perdue).
    clientKey: z.string().regex(CLIENT_KEY_PATTERN).optional(),
  })
  .refine((p) => (p.pickupLatitude === undefined) === (p.pickupLongitude === undefined), { message: "Position du départ incomplète" })
  .refine((p) => (p.latitude === undefined) === (p.longitude === undefined), { message: "Position de l'arrivée incomplète" })
  .refine((p) => p.pickupAddress.length >= 3 || p.pickupLatitude !== undefined, { message: "Indiquez l'adresse ou la position du départ" })
  .refine((p) => p.address.length >= 3 || p.latitude !== undefined, { message: "Indiquez l'adresse ou la position de l'arrivée" });

export type DriverParcelInput = z.infer<typeof driverParcelInput>;

// Prix retenu : celui du livreur s'il en donne un, sinon la grille. Signalé quand il diffère de la grille, ou quand
// la grille n'a pas pu le calculer (positions manquantes).
export function settlePrice(grid: number | null, typed: number | undefined): { fee: number; driverPriced: boolean } | null {
  if (typed !== undefined && typed > 0) return { fee: typed, driverPriced: grid === null || typed !== grid };
  if (grid === null) return null;
  return { fee: grid, driverPriced: false };
}

export const PRICE_NEEDED = "Départ ou arrivée sans position sur la carte : écrivez le prix convenu avec le client";

export async function createDriverParcel(prisma: PrismaClient, notifier: Notifier, driverId: string, input: DriverParcelInput, origin = "", now = new Date()) {
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { name: true, status: true, active: true } });
  if (!driver || driver.status !== "APPROVED" || !driver.active) throw new HttpError(403, "Compte livreur non actif");
  if (!(await moduleOn(prisma, "PARCEL"))) throw new HttpError(409, PARCEL_CLOSED);
  const settings = await getSettings(prisma);
  const category = input.parcelCategoryId ? await prisma.parcelCategory.findFirst({ where: { id: input.parcelCategoryId, active: true } }) : null;
  if (input.parcelCategoryId && !category) throw new HttpError(400, "Type de colis inconnu");

  const pickup = { latitude: input.pickupLatitude ?? null, longitude: input.pickupLongitude ?? null };
  const drop = input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude } : null;
  const priced = await priceParcel(prisma, settings, pickup, drop, { surcharge: 0, perKgFee: 0 }, 0, now);
  const grid = priced.km === null ? null : priced.fee + priced.extraFee;
  if (input.preview) return { preview: true as const, gridFee: grid, km: priced.km, zone: priced.zoneName };

  const price = settlePrice(grid, input.price);
  if (!price) throw new HttpError(400, PRICE_NEEDED);
  const customerPhone = normalizePhone(input.customerPhone) ?? input.customerPhone;
  const customer = await prisma.customer.findFirst({ where: { phone: customerPhone, deletedAt: null }, select: { id: true } });

  const once = await createOrderOnceByKey(prisma, input.clientKey, { type: "PARCEL", driverId }, async () =>
    createOrderWithCode(prisma, {
      type: "PARCEL",
      clientKey: input.clientKey ?? null,
      source: "DRIVER",
      createdBy: driver.name,
      customerId: customer?.id ?? null,
      zoneId: priced.zoneId,
      distanceKm: priced.km,
      customerName: input.customerName,
      customerPhone,
      pickupAddress: input.pickupAddress || "Position du départ sur la carte",
      pickupLatitude: pickup.latitude,
      pickupLongitude: pickup.longitude,
      address: input.address || "Position sur la carte",
      latitude: drop?.latitude ?? null,
      longitude: drop?.longitude ?? null,
      locationSource: drop ? "SENDER" : null,
      recipientName: input.recipientName,
      recipientPhone: normalizePhone(input.recipientPhone) ?? input.recipientPhone,
      parcelCategoryId: category?.id ?? null,
      note: input.note || null,
      paymentMethod: "CASH",
      payer: input.payer,
      subtotal: 0,
      deliveryFee: price.fee,
      extraFee: 0,
      total: price.fee,
      driverId,
    }),
  ).catch((e) => {
    throw e instanceof ClientKeyTakenError ? new HttpError(e.status, e.message) : e;
  });
  const order = once.order;
  if (once.duplicate) return { preview: false as const, duplicate: true, order, driverPriced: false, gridFee: grid };

  // Déjà au livreur : affectation acceptée tout de suite (comme une course qu'il aurait acceptée).
  await prisma.driverAssignment.create({ data: { orderId: order.id, driverId, status: "ACCEPTED", createdAt: now, respondedAt: new Date(now.getTime() + 1000), assignedBy: driver.name } });
  await prisma.orderTrack.upsert({
    where: { orderId: order.id },
    create: { orderId: order.id, gridFee: grid, driverPriced: price.driverPriced },
    update: { gridFee: grid, driverPriced: price.driverPriced },
  });

  const changed = price.driverPriced ? (grid === null ? " · prix écrit par le livreur (pas de grille)" : ` · prix changé (grille ${formatFcfa(grid)})`) : "";
  void notifier
    .staff("ORDERS", {
      title: `Colis ${order.code} saisi par ${driver.name}`,
      body: `${input.pickupAddress || "Départ sur la carte"} → ${input.address || "Arrivée sur la carte"} · ${formatFcfa(price.fee)}${changed}`.slice(0, 180),
      url: `/admin/commandes/${order.id}`,
      tag: `order-${order.id}`,
    })
    .catch(() => {});

  const track = origin ? ` Suivez-le ici : ${origin.replace(/\/$/, "")}/commande/${order.code}` : "";
  const toPay = input.payer === "RECIPIENT" ? `Le destinataire paie ${formatFcfa(price.fee)} à la livraison.` : `À payer : ${formatFcfa(price.fee)}.`;
  const text = `Bonjour ${input.customerName.split(" ")[0]}, votre envoi Zedeka ${order.code} est enregistré. ${toPay}${track}`;
  const digits = normalizePhone(input.customerPhone);
  return {
    preview: false as const,
    duplicate: false,
    order,
    driverPriced: price.driverPriced,
    gridFee: grid,
    message: { text, whatsappUrl: `https://wa.me/${digits ? digits.slice(1) : input.customerPhone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` },
  };
}
