import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "../notify.js";
import { staffName } from "../team.js";
import { guessNetwork, NETWORK_LABEL, NETWORKS, type PaymentProvider, togoPhone } from "../payments/provider.js";
import { PaymentRuleError, refreshTransfer, startTransfer } from "../payments/service.js";
import { HttpError, write } from "./adminWrite.js";

// Versements mobile money depuis le compte marchand de Zedeka (finances : écriture réservée à la direction,
// src/team.ts). Relevé d'un restaurant : son montant, au numéro de reversement du commerce. Livreur indépendant :
// montant saisi, à son numéro (ou un autre numéro saisi).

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
      if (await prisma.mobileTransfer.count({ where: { settlementId: id, status: { in: ["PENDING", "SENT"] } } })) throw new HttpError(409, "Un versement est déjà en cours pour ce relevé");
      return asHttp(() =>
        startTransfer(prisma, p, { kind: "RESTAURANT", settlementId: id, phone, name: s.restaurant.name, amount: s.amountDue, network, note: `Relevé Zedeka ${s.restaurant.name}`, createdBy: staffName(res) ?? "Direction" }),
      );
    }),
  );

  // Verser une somme à un livreur indépendant (gains des livraisons payées en ligne, avance sur les plats…).
  router.post(
    "/finance/mobile/drivers/:id/transfer",
    write(
      z.object({ amount: z.number().int().min(100).max(1_000_000), network: z.enum(NETWORKS).optional(), phone: z.string().max(20).optional(), note: z.string().trim().min(3, "Indiquez le motif").max(200) }),
      async (data, id, res) => {
        const p = need();
        const d = await prisma.driver.findUnique({ where: { id }, select: { name: true, phone: true, employment: true, deletedAt: true } });
        if (!d || d.deletedAt) throw new HttpError(404, "Livreur introuvable");
        if (d.employment !== "FREELANCE") throw new HttpError(409, "Les livreurs salariés sont payés par la paie, pas par versement");
        const phone = togoPhone(data.phone || d.phone);
        if (!phone) throw new HttpError(400, "Numéro togolais invalide");
        const network = data.network ?? guessNetwork(phone);
        if (!network) throw new HttpError(400, "Choisissez le réseau du numéro (Mixx ou Flooz)");
        return asHttp(() => startTransfer(prisma, p, { kind: "DRIVER", driverId: id, phone, name: d.name, amount: data.amount, network, note: data.note, createdBy: staffName(res) ?? "Direction" }));
      },
    ),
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
