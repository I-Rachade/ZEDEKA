import { randomBytes } from "node:crypto";
import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";

// Borne de commande (kiosque) : une tablette posée dans le restaurant, ouverte sur /borne/<token>. Le client choisit
// ses plats, indique sur place ou à emporter, et paie au comptoir. La commande arrive dans l'espace restaurant comme une
// commande à emporter, avec un numéro d'appel du jour (1, 2, 3…) que le client garde et que le comptoir annonce.

// 16 caractères aléatoires (96 bits) : un lien de borne ne se devine pas. Préfixe « k » pour ne pas le confondre
// avec un QR code de table (12 caractères).
export const newKioskToken = () => `k${randomBytes(12).toString("base64url")}`;

export const isKioskToken = (t: unknown): t is string => typeof t === "string" && /^k[A-Za-z0-9_-]{16}$/.test(t);

export const KIOSK_MODES = ["SUR_PLACE", "A_EMPORTER"] as const;
export type KioskMode = (typeof KIOSK_MODES)[number];

// Libellé de l'adresse d'une commande de borne.
export const kioskAddress = (mode: KioskMode, restaurantName: string) =>
  mode === "SUR_PLACE" ? `Borne, sur place chez ${restaurantName}` : `Borne, à emporter chez ${restaurantName}`;

// Nom affiché quand le client ne donne pas de prénom.
export const kioskCustomerName = (n: number) => `Borne n° ${n}`;

// Jour d'une commande de borne (AAAA-MM-JJ) : Lomé vit à l'heure UTC, la journée commence à minuit UTC.
export const kioskDay = (now: Date) => now.toISOString().slice(0, 10);

// Numéro d'appel suivant du jour, commun à toutes les bornes du restaurant. Le compteur du jour (KioskCounter) est
// augmenté en une seule écriture : deux bornes qui valident en même temps reçoivent deux numéros différents. Le premier
// numéro du jour repart après les commandes déjà passées (journée commencée avant la mise en place du compteur).
export async function nextKioskNumber(prisma: PrismaClient, restaurantId: string, now = new Date()) {
  const day = kioskDay(now);
  const start = new Date(`${day}T00:00:00.000Z`);
  const last = await prisma.order.findFirst({
    where: { restaurantId, kioskNumber: { not: null }, createdAt: { gte: start } },
    orderBy: { kioskNumber: "desc" },
    select: { kioskNumber: true },
  });
  const counter = await prisma.kioskCounter.upsert({
    where: { restaurantId_day: { restaurantId, day } },
    create: { restaurantId, day, last: (last?.kioskNumber ?? 0) + 1 },
    update: { last: { increment: 1 } },
    select: { last: true },
  });
  return counter.last;
}

// Écran client : chaque numéro dans sa colonne. « À payer » : commande annoncée qui attend le paiement au comptoir
// (restaurant réglé « en cuisine après paiement ») ; « En préparation » : reçue, acceptée ou en cuisine ; « Prête ».
export function kioskScreen(orders: { kioskNumber: number | null; status: string; paymentStatus: string }[], payFirst: boolean) {
  const toPay: number[] = [];
  const preparing: number[] = [];
  const ready: number[] = [];
  for (const o of orders) {
    if (o.kioskNumber == null) continue;
    if (o.status === "READY") ready.push(o.kioskNumber);
    else if (o.status === "PENDING" && payFirst && o.paymentStatus !== "PAID") toPay.push(o.kioskNumber);
    else preparing.push(o.kioskNumber);
  }
  return { toPay, preparing, ready };
}

// Bornes d'un restaurant : chaque tablette ouverte sur le lien de borne reçoit un numéro et un nom au premier
// lancement (« Borne 2 », ou un nom choisi : « Borne 2 · Entrée »). Le nom est copié sur chaque commande.
export const MAX_KIOSK_DEVICES = 30;
export const kioskDeviceName = (raw: unknown, number: number) => {
  const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  return name || `Borne ${number}`;
};
// Nom imprimé sur le bon et copié sur la commande : « Borne 2 · Entrée », ou « Borne 2 » sans nom choisi.
export const kioskDeviceLabel = (d: { number: number; name: string }) => (d.name === `Borne ${d.number}` ? d.name : `Borne ${d.number} · ${d.name}`);
// Une borne est « en ligne » si elle a donné signe de vie depuis moins de 5 minutes (elle le fait toutes les 2 min).
export const KIOSK_ONLINE_MS = 5 * 60_000;

export async function registerKioskDevice(prisma: PrismaClient, restaurantId: string, rawName: unknown) {
  const devices = await prisma.kioskDevice.findMany({ where: { restaurantId }, select: { number: true } });
  if (devices.length >= MAX_KIOSK_DEVICES) return null;
  const number = devices.reduce((m, d) => Math.max(m, d.number), 0) + 1;
  return prisma.kioskDevice.create({
    data: { restaurantId, number, name: kioskDeviceName(rawName, number), lastSeenAt: new Date() },
    select: { id: true, number: true, name: true },
  });
}

// Routes de l'espace restaurant (gérant et manageuse) : voir, créer ou changer le lien de la borne, ou l'arrêter.
// Changer le lien coupe aussitôt les tablettes ouvertes sur l'ancien.
export function kioskPanelRouter(prisma: PrismaClient, me: (res: Response) => string) {
  const router = Router();
  const show = async (id: string) => {
    const r = await prisma.restaurant.findUnique({ where: { id }, select: { kioskToken: true, kioskPayFirst: true } });
    return { token: r?.kioskToken ?? null, payFirst: !!r?.kioskPayFirst };
  };

  router.get("/", async (_req, res) => {
    res.json(await show(me(res)));
  });

  router.post("/", async (_req, res) => {
    const id = me(res);
    await prisma.restaurant.update({ where: { id }, data: { kioskToken: newKioskToken() } });
    res.status(201).json(await show(id));
  });

  // Réglage : les commandes de la borne partent en cuisine tout de suite, ou seulement après paiement au comptoir.
  router.patch("/", async (req, res) => {
    const id = me(res);
    const payFirst = (req.body as { payFirst?: unknown } | undefined)?.payFirst;
    if (typeof payFirst !== "boolean") {
      res.status(400).json({ error: "Réglage invalide" });
      return;
    }
    await prisma.restaurant.update({ where: { id }, data: { kioskPayFirst: payFirst } });
    res.json(await show(id));
  });

  // Bornes reliées : nom, en ligne ou non, commandes du jour.
  router.get("/devices", async (_req, res) => {
    const restaurantId = me(res);
    const now = new Date();
    const start = new Date(`${kioskDay(now)}T00:00:00.000Z`);
    const [devices, orders] = await Promise.all([
      prisma.kioskDevice.findMany({ where: { restaurantId }, orderBy: { number: "asc" }, select: { id: true, number: true, name: true, lastSeenAt: true, createdAt: true } }),
      prisma.order.findMany({ where: { restaurantId, kioskNumber: { not: null }, createdAt: { gte: start } }, select: { kioskDeviceId: true } }),
    ]);
    const today = new Map<string, number>();
    for (const o of orders) if (o.kioskDeviceId) today.set(o.kioskDeviceId, (today.get(o.kioskDeviceId) ?? 0) + 1);
    res.json(
      devices.map((d) => ({
        ...d,
        online: !!d.lastSeenAt && now.getTime() - d.lastSeenAt.getTime() < KIOSK_ONLINE_MS,
        ordersToday: today.get(d.id) ?? 0,
      })),
    );
  });

  // Dernières commandes des bornes du jour, toutes ou d'une seule borne (?device=<id>).
  router.get("/orders", async (req, res) => {
    const restaurantId = me(res);
    const device = typeof req.query.device === "string" && req.query.device ? req.query.device : undefined;
    const start = new Date(`${kioskDay(new Date())}T00:00:00.000Z`);
    const orders = await prisma.order.findMany({
      where: { restaurantId, kioskNumber: { not: null }, createdAt: { gte: start }, ...(device ? { kioskDeviceId: device } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, code: true, kioskNumber: true, kioskDeviceId: true, kioskDeviceName: true, total: true, status: true, createdAt: true },
    });
    res.json(orders);
  });

  router.patch("/devices/:id", async (req, res) => {
    const restaurantId = me(res);
    const device = await prisma.kioskDevice.findFirst({ where: { id: req.params.id, restaurantId }, select: { id: true, number: true } });
    if (!device) {
      res.status(404).json({ error: "Borne introuvable" });
      return;
    }
    const updated = await prisma.kioskDevice.update({ where: { id: device.id }, data: { name: kioskDeviceName((req.body as { name?: unknown })?.name, device.number) }, select: { id: true, number: true, name: true } });
    res.json(updated);
  });

  // Retirer une borne : la tablette redemande son nom au prochain signe de vie. Ses commandes gardent son nom.
  router.delete("/devices/:id", async (req, res) => {
    const restaurantId = me(res);
    const { count } = await prisma.kioskDevice.deleteMany({ where: { id: req.params.id, restaurantId } });
    if (!count) {
      res.status(404).json({ error: "Borne introuvable" });
      return;
    }
    res.status(204).end();
  });

  router.delete("/", async (_req, res) => {
    const id = me(res);
    await prisma.restaurant.update({ where: { id }, data: { kioskToken: null } });
    res.json(await show(id));
  });

  return router;
}
