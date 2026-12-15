import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { owedSubtotal, SETTLED_BY_STATEMENT } from "../orderFlow.js";
import { cashToRemit, COST_SELECT, depositBalances, driverAdvance, depositMovements, TO_REMIT } from "../deposit.js";
import { staffName } from "../team.js";
import { ACTIVE_TRANSFER_STATUSES } from "../payments/service.js";
import { getSettings } from "../util.js";
import { HttpError, write } from "./adminWrite.js";

const settlementInput = z.object({
  restaurantId: z.string().min(1),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

// Façons de régler un relevé.
export const PAYOUT_METHODS = ["CASH", "MOBILE_MONEY"] as const;

const period = (from: string, to: string) => ({ gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T23:59:59.999Z`) });

// Ce que Zedeka doit au restaurant : les plats vendus par Zedeka, moins toute sa commission (y compris celle des
// retraits encaissés au comptoir). Négatif : le restaurant doit la différence à Zedeka.
// Remises et frais de livraison restent à la charge ou au profit de Zedeka.
type StatementOrder = { subtotal: number; commission: number; fulfillment?: string; paymentMethod?: string; discount?: number; promoPayer?: string | null };
// Remise d'un code promo payé par le restaurant sur une commande encaissée par Zedeka : retenue sur le relevé.
// (Au comptoir, le restaurant a déjà encaissé le prix remisé : rien à retenir.)
export const restaurantPromoCost = (o: StatementOrder) =>
  o.promoPayer === "RESTAURANT" && owedSubtotal({ fulfillment: "DELIVERY", paymentMethod: "MOBILE_MONEY", ...o }) > 0 ? (o.discount ?? 0) : 0;
export function settlementTotals(orders: StatementOrder[]) {
  const orderTotal = orders.reduce((s, o) => s + owedSubtotal({ fulfillment: "DELIVERY", paymentMethod: "MOBILE_MONEY", ...o }), 0);
  const commission = orders.reduce((s, o) => s + o.commission, 0);
  const promos = orders.reduce((s, o) => s + restaurantPromoCost(o), 0);
  return { orderCount: orders.length, orderTotal, commission, amountDue: orderTotal - commission - promos };
}

// Relevé (espèces ou reversement) sans transaction : le relevé est créé vide, les commandes encore libres lui sont
// rattachées par une mise à jour conditionnelle, puis ses totaux sont calculés sur les commandes rattachées.
// Deux clics en même temps donnent au plus un relevé avec des commandes ; l'autre est supprimé.
export async function claimInto<T extends { id: string }>(
  pending: () => Promise<{ id: string }[]>,
  emptyMessage: string,
  create: () => Promise<T>,
  attach: (ids: string[], recordId: string) => Promise<{ count: number }>,
  finish: (recordId: string) => Promise<T>,
  remove: (recordId: string) => Promise<unknown>,
): Promise<T> {
  const ids = (await pending()).map((o) => o.id);
  if (ids.length === 0) throw new HttpError(400, emptyMessage);
  const record = await create();
  const { count } = await attach(ids, record.id);
  if (count === 0) {
    await remove(record.id);
    throw new HttpError(409, emptyMessage);
  }
  return finish(record.id);
}

export function adminFinanceRouter(prisma: PrismaClient) {
  const router = Router();

  // Espèces encaissées par chaque livreur et pas encore remises à Zedeka.
  router.get("/finance/cash", async (_req, res) => {
    const [drivers, orders, history] = await Promise.all([
      prisma.driver.findMany({ where: { status: "APPROVED", deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, employment: true } }),
      prisma.order.findMany({
        // Espèces reçues, et commandes où le livreur a payé les plats au restaurant (avance retenue).
        where: { ...TO_REMIT, driverId: { not: null } },
        select: {
          id: true,
          code: true,
          total: true,
          cashCollected: true,
          cashNote: true,
          driverEarning: true,
          deliveredAt: true,
          driverId: true,
          paymentMethod: true,
          paidByDriver: true,
          ...COST_SELECT,
        },
        orderBy: { deliveredAt: "asc" },
      }),
      prisma.cashCollection.findMany({
        orderBy: { createdAt: "desc" },
        take: 30,
        include: { driver: { select: { name: true } }, _count: { select: { orders: true } } },
      }),
    ]);
    res.json({
      drivers: drivers.map((d) => {
        const mine = orders.filter((o) => o.driverId === d.id);
        return {
          ...d,
          orders: mine,
          // Montant déclaré reçu par le livreur (avec motif en cas d'écart), sinon le total, moins ce qu'il a payé
          // aux restaurants sur place.
          cashHeld: mine.reduce((s, o) => s + cashToRemit(o), 0),
          earnings: mine.reduce((s, o) => s + o.driverEarning, 0),
          advances: mine.reduce((s, o) => s + driverAdvance(o), 0),
        };
      }),
      history,
    });
  });

  router.post(
    "/finance/cash",
    write(z.object({ driverId: z.string().min(1), note: z.string().trim().max(200).optional() }), (data) =>
      // D1 n'a pas de transactions : on crée le relevé, on y rattache les commandes encore libres (une commande
      // ne peut être prise que par un seul relevé), puis on calcule le montant sur ce qui a vraiment été rattaché.
      claimInto(
        () =>
          prisma.order.findMany({
            where: { driverId: data.driverId, ...TO_REMIT },
            select: { id: true },
          }),
        "Aucune somme à encaisser pour ce livreur",
        () => prisma.cashCollection.create({ data: { driverId: data.driverId, amount: 0, note: data.note } }),
        (ids, collectionId) =>
          prisma.order.updateMany({ where: { id: { in: ids }, cashCollectionId: null }, data: { cashCollectionId: collectionId, paymentStatus: "PAID" } }),
        async (collectionId) => {
          const claimed = await prisma.order.findMany({
            where: { cashCollectionId: collectionId },
            select: { total: true, cashCollected: true, paymentMethod: true, paidByDriver: true, ...COST_SELECT },
          });
          return prisma.cashCollection.update({ where: { id: collectionId }, data: { amount: claimed.reduce((s, o) => s + cashToRemit(o), 0) } });
        },
        (collectionId) => prisma.cashCollection.delete({ where: { id: collectionId } }),
      ),
    ),
  );

  // Aperçu des reversements : commandes repas livrées et non réglées, par restaurant.
  router.get("/finance/settlements/preview", async (req, res) => {
    const parsed = settlementInput.omit({ restaurantId: true }).safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Période invalide" });
      return;
    }
    const orders = await prisma.order.findMany({
      where: {
        type: "FOOD",
        status: "DELIVERED",
        settlementId: null,
        restaurantId: { not: null },
        ...SETTLED_BY_STATEMENT,
        deliveredAt: period(parsed.data.from, parsed.data.to),
      },
      select: { restaurantId: true, subtotal: true, commission: true, fulfillment: true, paymentMethod: true, discount: true, promoPayer: true },
    });
    const restaurants = await prisma.restaurant.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
    res.json(
      restaurants
        .map((r) => ({ ...r, ...settlementTotals(orders.filter((o) => o.restaurantId === r.id)) }))
        .filter((r) => r.orderCount > 0),
    );
  });

  router.get("/finance/settlements", async (_req, res) => {
    res.json(
      await prisma.restaurantSettlement.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { restaurant: { select: { name: true, payoutPhone: true } } },
      }),
    );
  });

  router.post(
    "/finance/settlements",
    write(settlementInput, (data) =>
      claimInto(
        () =>
          prisma.order.findMany({
            where: { restaurantId: data.restaurantId, type: "FOOD", status: "DELIVERED", settlementId: null, deliveredAt: period(data.from, data.to), ...SETTLED_BY_STATEMENT },
            select: { id: true },
          }),
        "Aucune commande à régler sur cette période",
        () =>
          prisma.restaurantSettlement.create({
            data: {
              restaurantId: data.restaurantId,
              periodStart: new Date(`${data.from}T00:00:00Z`),
              periodEnd: new Date(`${data.to}T23:59:59.999Z`),
              ...settlementTotals([]),
            },
          }),
        (ids, settlementId) => prisma.order.updateMany({ where: { id: { in: ids }, settlementId: null }, data: { settlementId } }),
        async (settlementId) => {
          const claimed = await prisma.order.findMany({ where: { settlementId }, select: { subtotal: true, commission: true, fulfillment: true, paymentMethod: true, discount: true, promoPayer: true } });
          return prisma.restaurantSettlement.update({ where: { id: settlementId }, data: settlementTotals(claimed) });
        },
        (settlementId) => prisma.restaurantSettlement.delete({ where: { id: settlementId } }),
      ),
    ),
  );

  // Dépôts de Zedeka chez les restaurants : solde de chacun, montant habituel et seuil d'alerte.
  router.get("/finance/deposits", async (_req, res) => {
    const [restaurants, balances, settings] = await Promise.all([
      prisma.restaurant.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, active: true } }),
      depositBalances(prisma),
      getSettings(prisma),
    ]);
    res.json({
      amount: settings.depositAmount,
      threshold: settings.depositLowThreshold,
      restaurants: restaurants
        .filter((r) => r.active || balances.has(r.id))
        .map((r) => {
          const b = balances.get(r.id) ?? { active: false, deposited: 0, consumed: 0, balance: 0, lastDepositAt: null };
          return { ...r, ...b, low: b.active && b.balance < settings.depositLowThreshold };
        }),
    });
  });

  router.get("/finance/deposits/:id", async (req, res) => {
    res.json(await depositMovements(prisma, req.params.id, 50));
  });

  // Dépôt ou recharge (montant positif), correction (négatif, motif obligatoire).
  router.post(
    "/finance/deposits",
    write(
      z.object({
        restaurantId: z.string().min(1),
        amount: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, "Indiquez un montant"),
        note: z.string().trim().max(200).optional(),
      }),
      async (data, _id, res) => {
        if (data.amount < 0 && !data.note) throw new HttpError(400, "Indiquez le motif de la correction");
        const restaurant = await prisma.restaurant.findUnique({ where: { id: data.restaurantId }, select: { id: true } });
        if (!restaurant) throw new HttpError(404, "Restaurant introuvable");
        return prisma.restaurantDeposit.create({ data: { restaurantId: data.restaurantId, amount: data.amount, note: data.note || null, createdBy: staffName(res) } });
      },
    ),
  );

  // Relevé réglé : en espèces ou par mobile money au numéro de reversement du commerce (référence de la
  // transaction facultative). Annuler le règlement efface ces détails.
  router.patch(
    "/finance/settlements/:id",
    write(
      z.object({
        paid: z.boolean(),
        method: z.enum(PAYOUT_METHODS).default("CASH"),
        reference: z.string().trim().max(60).optional(),
      }),
      async (data, id, res) => {
        const settlement = await prisma.restaurantSettlement.findUnique({ where: { id }, select: { restaurant: { select: { payoutPhone: true } } } });
        if (!settlement) throw new HttpError(404, "Relevé introuvable");
        // Versement mobile money en cours, envoyé ou à l'état inconnu : on ne règle ni ne rouvre le relevé à la main,
        // sinon il pourrait être payé deux fois (audit du 15 décembre 2026).
        if (await prisma.mobileTransfer.count({ where: { settlementId: id, status: { in: ACTIVE_TRANSFER_STATUSES } } })) {
          throw new HttpError(409, "Un versement mobile money est en cours ou envoyé pour ce relevé : réglez-le d'abord dans les versements");
        }
        if (!data.paid) {
          return prisma.restaurantSettlement.update({ where: { id }, data: { paidAt: null, payoutMethod: null, payoutPhone: null, payoutRef: null, paidBy: null } });
        }
        const phone = settlement.restaurant.payoutPhone;
        if (data.method === "MOBILE_MONEY" && !phone) throw new HttpError(400, "Ce commerce n'a pas de numéro mobile money : ajoutez-le dans sa fiche");
        return prisma.restaurantSettlement.update({
          where: { id },
          data: {
            paidAt: new Date(),
            payoutMethod: data.method,
            payoutPhone: data.method === "MOBILE_MONEY" ? phone : null,
            payoutRef: data.reference || null,
            paidBy: staffName(res),
          },
        });
      },
    ),
  );

  return router;
}
