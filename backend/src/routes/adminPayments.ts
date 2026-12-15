import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "../notify.js";
import { isDirector, staffName, staffRole } from "../team.js";
import { guessNetwork, NETWORK_LABEL, NETWORKS, type PaymentProvider, togoPhone } from "../payments/provider.js";
import { abandonTransfer, PaymentRuleError, refreshTransfer, startTransfer } from "../payments/service.js";
import { HttpError, write } from "./adminWrite.js";

// Versements mobile money depuis le compte marchand de Zedeka (finances : écriture réservée à la direction,
// src/team.ts). Relevé d'un restaurant : son montant, au numéro de reversement du commerce. Livreur indépendant :
// montant saisi, à son numéro (ou un autre numéro saisi).

// Fenêtre du contrôle des doublons d'un versement à un livreur (audit du 15 décembre 2026).
export const DUPLICATE_WINDOW_MS = 10 * 60_000;

type Config = { notifier: Notifier; provider: PaymentProvider | null };

const asHttp = async <T>(run: () => Promise<T>) => {
  try {
    return await run();
  } catch (e) {
    if (e instanceof PaymentRuleError) throw new HttpError(e.status, e.message);
    throw e;
  }
};

export function adminPaymentsRouter(prisma: PrismaClient, config: Config) {
  const router = Router();
  const { provider } = config;
  const need = () => {
    if (!provider) throw new HttpError(503, "Paiement mobile money non configuré : secrets FEDAPAY_SECRET_KEY et FEDAPAY_WEBHOOK_SECRET à poser");
    return provider;
  };

  router.get("/finance/mobile", async (_req, res) => {
    const [transfers, payments] = await Promise.all([
      prisma.mobileTransfer.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.mobilePayment.findMany({ orderBy: { createdAt: "desc" }, take: 50, include: { order: { select: { code: true } } } }),
    ]);
    res.json({
      configured: !!provider,
      provider: provider?.name ?? null,
      live: provider?.live ?? false,
      networks: NETWORKS.map((id) => ({ id, label: NETWORK_LABEL[id] })),
      transfers,
      payments: payments.map(({ order, ...p }) => ({ ...p, orderCode: order.code })),
    });
  });

  // Verser un relevé au restaurant.
  router.post(
    "/finance/settlements/:id/transfer",
    write(z.object({ network: z.enum(NETWORKS).optional() }), async (data, id, res) => {
      const p = need();
      const s = await prisma.restaurantSettlement.findUnique({ where: { id }, include: { restaurant: { select: { name: true, payoutPhone: true } } } });
      if (!s) throw new HttpError(404, "Relevé introuvable");
      if (s.paidAt) throw new HttpError(409, "Relevé déjà réglé");
      if (s.amountDue <= 0) throw new HttpError(409, "Rien à verser : le restaurant doit la différence à Zedeka");
      const phone = s.restaurant.payoutPhone ? togoPhone(s.restaurant.payoutPhone) : null;
      if (!phone) throw new HttpError(400, "Ce commerce n'a pas de numéro mobile money : ajoutez-le dans sa fiche");
      const network = data.network ?? guessNetwork(phone);
      if (!network) throw new HttpError(400, "Choisissez le réseau du numéro (Mixx ou Flooz)");
      // Un seul versement par relevé : vérifié et réservé de façon atomique dans startTransfer (claimSettlement).
      return asHttp(() =>
        startTransfer(prisma, p, { kind: "RESTAURANT", settlementId: id, phone, name: s.restaurant.name, amount: s.amountDue, network, note: `Relevé Zedeka ${s.restaurant.name}`, createdBy: staffName(res) ?? "Direction" }),
      );
    }),
  );

  // Verser une somme à un livreur indépendant (gains des livraisons payées en ligne, avance sur les plats…).
  router.post(
    "/finance/mobile/drivers/:id/transfer",
    write(
      z.object({
        amount: z.number().int().min(100).max(1_000_000),
        network: z.enum(NETWORKS).optional(),
        phone: z.string().max(20).optional(),
        note: z.string().trim().min(3, "Indiquez le motif").max(200),
        // Clé tirée par l'écran à chaque nouveau versement : un double clic ou un renvoi ne verse pas deux fois.
        idempotencyKey: z.string().trim().min(8).max(80).optional(),
        // Même livreur, même montant dans les 10 minutes : refusé sauf confirmation explicite.
        confirm: z.boolean().optional(),
      }),
      async (data, id, res) => {
        const p = need();
        if (data.idempotencyKey) {
          const same = await prisma.mobileTransfer.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
          if (same) {
            if (same.driverId !== id) throw new HttpError(409, "Clé de versement déjà utilisée");
            return same;
          }
        }
        if (!data.confirm) {
          const recent = await prisma.mobileTransfer.count({
            where: { driverId: id, amount: data.amount, status: { not: "FAILED" }, createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) } },
          });
          if (recent) throw new HttpError(409, "Même montant déjà versé à ce livreur il y a moins de 10 minutes : confirmez pour verser encore");
        }
        const d = await prisma.driver.findUnique({ where: { id }, select: { name: true, phone: true, employment: true, deletedAt: true } });
        if (!d || d.deletedAt) throw new HttpError(404, "Livreur introuvable");
        if (d.employment !== "FREELANCE") throw new HttpError(409, "Les livreurs salariés sont payés par la paie, pas par versement");
        const phone = togoPhone(data.phone || d.phone);
        if (!phone) throw new HttpError(400, "Numéro togolais invalide");
        const network = data.network ?? guessNetwork(phone);
        if (!network) throw new HttpError(400, "Choisissez le réseau du numéro (Mixx ou Flooz)");
        return asHttp(() =>
          startTransfer(prisma, p, { kind: "DRIVER", driverId: id, phone, name: d.name, amount: data.amount, network, note: data.note, createdBy: staffName(res) ?? "Direction", idempotencyKey: data.idempotencyKey }),
        );
      },
    ),
  );

  // Remboursements dus aux clients (audit du 15 décembre 2026) : commandes annulées mais payées en mobile money, ou
  // modifiées après paiement. Hors de /finance pour que l'adjoint et la managerin les traitent (team.ts).
  router.get("/refunds", async (_req, res) => {
    const select = {
      orderId: true,
      amount: true,
      reason: true,
      dueAt: true,
      refundedAt: true,
      refundRef: true,
      refundedBy: true,
      order: { select: { code: true, customerName: true, customerPhone: true, paymentMethod: true, status: true } },
    } as const;
    const [due, done] = await Promise.all([
      prisma.orderRefund.findMany({ where: { refundedAt: null }, orderBy: { dueAt: "asc" }, take: 200, select }),
      prisma.orderRefund.findMany({ where: { refundedAt: { not: null } }, orderBy: { refundedAt: "desc" }, take: 30, select }),
    ]);
    res.json({ due, totalDue: due.reduce((sum, r) => sum + r.amount, 0), done });
  });

  router.post(
    "/refunds/:id/refunded",
    write(z.object({ reference: z.string().trim().max(80).optional() }), async (data, id, res) => {
      if (!["DIRECTOR", "DEPUTY", "MANAGER"].includes(staffRole(res))) throw new HttpError(403, "Réservé à la direction, à l'adjoint et aux managerins");
      const { count } = await prisma.orderRefund.updateMany({
        where: { orderId: id, refundedAt: null },
        data: { refundedAt: new Date(), refundRef: data.reference || null, refundedBy: staffName(res) ?? "Direction" },
      });
      if (!count) throw new HttpError(409, "Remboursement introuvable ou déjà fait");
      return prisma.orderRefund.findUnique({ where: { orderId: id } });
    }),
  );

  // Versement à l'état inconnu, vérifié sur le compte du fournisseur : pas parti. Le relevé peut être versé à nouveau.
  router.post(
    "/finance/mobile/transfers/:id/abandon",
    write(z.object({ reason: z.string().trim().min(3, "Indiquez ce que vous avez vérifié").max(150) }), async (data, id, res) => {
      if (!isDirector(res)) throw new HttpError(403, "Réservé au directeur");
      const t = await asHttp(() => abandonTransfer(prisma, id, staffName(res) ?? "Direction", data.reason));
      if (!t) throw new HttpError(404, "Versement introuvable");
      return t;
    }),
  );

  // Revérifier un versement en attente.
  router.post(
    "/finance/mobile/transfers/:id/refresh",
    write(z.object({}), async (_data, id) => {
      const p = need();
      const t = await refreshTransfer(prisma, p, config.notifier, id);
      if (!t) throw new HttpError(404, "Versement introuvable");
      return t;
    }),
  );

  return router;
}
