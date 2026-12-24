import { type Request, type Response, Router } from "express";
import bcrypt from "bcryptjs";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "../notify.js";
import { NETWORKS, type PaymentProvider } from "../payments/provider.js";
import { checkPin, checkPinAttempt, type PinState, type PinTable, waitText } from "../pin.js";
import { available, walletOf, WalletError, getWalletConfig } from "../wallet.js";
import { type PayoutOwner, startPayout } from "../walletPayout.js";

// Solde des restaurants, marchands et livreurs : lecture et bouton « Retirer » (PORTEFEUILLE.md §8, §10).
// Monté DANS le routeur de chaque appli, après sa connexion : le titulaire vient toujours de la session.
// Chaque retrait demande le code PIN (ou, pour le gérant d'un restaurant, son mot de passe).

type Config = { notifier: Notifier; provider: PaymentProvider | null };
// owner : titulaire de la session (refuse avec WalletError s'il n'a pas le droit de retirer).
// checkSecret : vérifie le PIN ou le mot de passe, avec le compteur d'essais du compte.
export type ProWalletAccess = {
  owner: (req: Request, res: Response) => Promise<PayoutOwner & { requestedBy: string }>;
  checkSecret: (owner: PayoutOwner, secret: string) => Promise<void>;
  // Livreur : retrait refusé tant qu'il garde des espèces clients (§10.7).
  beforePayout?: (owner: PayoutOwner) => Promise<void>;
};

const payoutInput = z.object({ amount: z.number().int().positive().max(10_000_000), secret: z.string().min(4).max(200), network: z.enum(NETWORKS).optional() });

export function proWalletRouter(prisma: PrismaClient, config: Config, access: ProWalletAccess) {
  const router = Router();
  const fail = (res: Response, e: unknown) => {
    if (e instanceof WalletError) res.status(e.status).json({ error: e.message });
    else throw e;
  };

  router.get("/wallet", async (req, res) => {
    try {
      const owner = await access.owner(req, res);
      const settings = await getWalletConfig(prisma);
      const wallet = await walletOf(prisma, owner.type, owner.id);
      const [entries, payouts] = await Promise.all([
        prisma.walletEntry.findMany({ where: { walletId: wallet.id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, kind: true, amount: true, heldDelta: true, balanceAfter: true, orderId: true, note: true, createdAt: true } }),
        prisma.walletPayout.findMany({ where: { walletId: wallet.id }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, amount: true, phone: true, status: true, failure: true, createdAt: true, sentAt: true } }),
      ]);
      res.set("Cache-Control", "no-store").json({
        enabled: settings.walletSplitEnabled && !!config.provider,
        balance: wallet.balance,
        held: wallet.held,
        available: available(wallet),
        frozen: !!wallet.frozenAt,
        payoutPhone: owner.phone,
        payoutMin: settings.walletPayoutMin,
        payoutsPerDay: settings.walletDailyPayoutCount,
        entries,
        payouts,
      });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post("/wallet/payouts", async (req, res) => {
    try {
      const owner = await access.owner(req, res);
      const parsed = payoutInput.safeParse(req.body);
      if (!parsed.success) throw new WalletError(400, "Montant ou code invalide");
      await access.checkSecret(owner, parsed.data.secret);
      await access.beforePayout?.(owner);
      const payout = await startPayout(prisma, config.provider, config.notifier, await getWalletConfig(prisma), owner, { amount: parsed.data.amount, network: parsed.data.network, requestedBy: owner.requestedBy });
      res.status(201).json({ id: payout.id, status: payout.status, amount: payout.amount, phone: payout.phone });
    } catch (e) {
      fail(res, e);
    }
  });

  return router;
}

// ——— Vérification du PIN ou du mot de passe, avec le compteur d'essais du compte (blocage croissant, src/pin.ts) ———

export async function checkWithCounter(table: PinTable, id: string, row: PinState, matches: () => Promise<boolean>, wrong = "Code incorrect") {
  const checked = await checkPinAttempt(table, id, row, matches);
  if (checked.ok) return;
  if (!checked.locked) throw new WalletError(400, wrong);
  throw new WalletError(429, checked.untilCode ? "Code bloqué après trop d'essais : choisissez un nouveau code PIN pour le débloquer." : `Trop d'essais. Réessayez dans ${waitText(checked.minutes)}.`);
}

// ——— Titulaires ———

export function restaurantWalletAccess(prisma: PrismaClient): ProWalletAccess {
  return {
    owner: async (_req, res) => {
      // Retirer l'argent du commerce : le gérant seulement, jamais un membre de l'équipe (caissière, manageuse).
      if (res.locals.restaurantMemberId) throw new WalletError(403, "Seul le gérant peut retirer");
      const r = await prisma.restaurant.findUnique({ where: { id: String(res.locals.restaurantId) }, select: { id: true, name: true, payoutPhone: true, payoutPhoneChangedAt: true } });
      if (!r) throw new WalletError(404, "Commerce introuvable");
      return { type: "RESTAURANT", id: r.id, name: r.name, phone: r.payoutPhone, phoneChangedAt: r.payoutPhoneChangedAt, requestedBy: `Gérant ${r.name}` };
    },
    checkSecret: async (owner, secret) => {
      const r = await prisma.restaurant.findUnique({ where: { id: owner.id }, select: { pinHash: true, ownerPasswordHash: true, pinAttempts: true, pinLockedUntil: true, pinFailTotal: true } });
      if (!r) throw new WalletError(404, "Commerce introuvable");
      const usePin = /^\d{4}$/.test(secret) && !!r.pinHash;
      if (!usePin && !r.ownerPasswordHash) throw new WalletError(400, "Choisissez d'abord un mot de passe ou un code PIN");
      await checkWithCounter(prisma.restaurant as unknown as PinTable, owner.id, r, () => (usePin ? checkPin(secret, r.pinHash!) : bcrypt.compare(secret, r.ownerPasswordHash!)));
    },
  };
}

export function merchantWalletAccess(prisma: PrismaClient): ProWalletAccess {
  return {
    owner: async (_req, res) => {
      const m = res.locals.merchant as { id: string } | null;
      if (!m) throw new WalletError(403, "Compte marchand requis");
      const row = await prisma.merchant.findUnique({ where: { id: m.id }, select: { id: true, shopName: true, payoutPhone: true, payoutPhoneChangedAt: true, customerId: true } });
      if (!row) throw new WalletError(404, "Boutique introuvable");
      return { type: "MERCHANT", id: row.id, name: row.shopName, phone: row.payoutPhone, phoneChangedAt: row.payoutPhoneChangedAt, requestedBy: `Marchand ${row.shopName}` };
    },
    // PIN du compte client du marchand.
    checkSecret: async (owner, secret) => {
      const m = await prisma.merchant.findUnique({ where: { id: owner.id }, select: { customer: { select: { id: true, pinHash: true, pinAttempts: true, pinLockedUntil: true, pinFailTotal: true } } } });
      const c = m?.customer;
      if (!c?.pinHash) throw new WalletError(400, "Choisissez d'abord un code PIN dans votre profil");
      await checkWithCounter(prisma.customer as unknown as PinTable, c.id, c, () => checkPin(secret, c.pinHash!));
    },
    // Boutique suspendue par l'équipe : solde visible, mais plus de retrait (revue du 24 décembre 2026), le temps
    // de régler ce qui a motivé la suspension (colis perdus, contre-remboursements à vérifier).
    beforePayout: async (owner) => {
      const row = await prisma.merchant.findUnique({ where: { id: owner.id }, select: { active: true } });
      if (!row?.active) throw new WalletError(403, "Votre boutique est suspendue : retrait impossible, contactez Zedeka");
    },
  };
}

export function driverWalletAccess(prisma: PrismaClient): ProWalletAccess {
  return {
    owner: async (_req, res) => {
      const d = await prisma.driver.findUnique({ where: { id: String(res.locals.driverId) }, select: { id: true, name: true, phone: true, phoneChangedAt: true, deletedAt: true } });
      if (!d || d.deletedAt) throw new WalletError(404, "Compte livreur introuvable");
      return { type: "DRIVER", id: d.id, name: d.name, phone: d.phone, phoneChangedAt: d.phoneChangedAt, requestedBy: `Livreur ${d.name}` };
    },
    checkSecret: async (owner, secret) => {
      const d = await prisma.driver.findUnique({ where: { id: owner.id }, select: { pinHash: true, pinAttempts: true, pinLockedUntil: true, pinFailTotal: true } });
      if (!d?.pinHash) throw new WalletError(400, "Choisissez d'abord un code PIN");
      await checkWithCounter(prisma.driver as unknown as PinTable, owner.id, d, () => checkPin(secret, d.pinHash!));
    },
    beforePayout: async (owner) => {
      const cash = await prisma.order.count({ where: { driverId: owner.id, status: "DELIVERED", paymentMethod: "CASH", cashCollectionId: null } });
      if (cash) throw new WalletError(409, `Remettez d'abord les espèces de ${cash} course${cash > 1 ? "s" : ""} à Zedeka`);
    },
  };
}
