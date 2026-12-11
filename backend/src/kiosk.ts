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

// Numéro d'appel suivant du jour (Lomé vit à l'heure UTC : la journée commence à minuit UTC).
export async function nextKioskNumber(prisma: PrismaClient, restaurantId: string, now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const last = await prisma.order.findFirst({
    where: { restaurantId, kioskNumber: { not: null }, createdAt: { gte: start } },
    orderBy: { kioskNumber: "desc" },
    select: { kioskNumber: true },
  });
  return (last?.kioskNumber ?? 0) + 1;
}

// Routes de l'espace restaurant (gérant et manageuse) : voir, créer ou changer le lien de la borne, ou l'arrêter.
// Changer le lien coupe aussitôt les tablettes ouvertes sur l'ancien.
export function kioskPanelRouter(prisma: PrismaClient, me: (res: Response) => string) {
  const router = Router();
  const show = async (id: string) => {
    const r = await prisma.restaurant.findUnique({ where: { id }, select: { kioskToken: true } });
    return { token: r?.kioskToken ?? null };
  };

  router.get("/", async (_req, res) => {
    res.json(await show(me(res)));
  });

  router.post("/", async (_req, res) => {
    const id = me(res);
    await prisma.restaurant.update({ where: { id }, data: { kioskToken: newKioskToken() } });
    res.status(201).json(await show(id));
  });

  router.delete("/", async (_req, res) => {
    const id = me(res);
    await prisma.restaurant.update({ where: { id }, data: { kioskToken: null } });
    res.json(await show(id));
  });

  return router;
}
