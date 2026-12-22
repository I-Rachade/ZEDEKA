import { type Request, type Response, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "../notify.js";
import { NETWORK_LABEL, NETWORKS, type PaymentProvider, guessNetwork, togoPhone } from "../payments/provider.js";
import { checkPin, PIN_LOCK_MS, PIN_MAX_ATTEMPTS, reservePinAttempt } from "../pin.js";
import { normalizeCode } from "../pricing.js";
import { getSettings } from "../util.js";
import { available, walletOf, WalletError } from "../wallet.js";
import { payOrderFromWallet, refreshTopup, startTopup } from "../walletCustomer.js";
import { linkedCustomerId } from "./customer.js";

// Solde client (PORTEFEUILLE.md §6, §7, §14). Toutes les routes demandent un client connecté (jeton signé et non
// révoqué) ; le compte vient toujours du jeton, jamais de la requête. Il n'existe ici AUCUNE route d'envoi entre
// clients ni de retrait : un client ne sort jamais d'argent de son solde.

type Config = { secret: string; notifier: Notifier; provider: PaymentProvider | null };

const topupInput = z.object({ amount: z.number().int().positive().max(10_000_000), phone: z.string().min(8).max(20), network: z.enum(NETWORKS) });
const payInput = z.object({ pin: z.string().regex(/^\d{4}$/, "Code PIN à 4 chiffres") });

export function walletRouter(prisma: PrismaClient, config: Config) {
  const router = Router();
  const { provider } = config;

  async function me(req: Request) {
    const id = await linkedCustomerId(prisma, req, config.secret);
    if (!id) throw new WalletError(401, "Connectez-vous pour utiliser votre solde");
    return id;
  }

  const fail = (res: Response, e: unknown) => {
    if (e instanceof WalletError) res.status(e.status).json({ error: e.message });
    else throw e;
  };

  // Solde, limites et derniers mouvements.
  router.get("/wallet", async (req, res) => {
    try {
      const customerId = await me(req);
      const settings = await getSettings(prisma);
      const on = settings.walletEnabled && !!provider;
      const wallet = await walletOf(prisma, "CUSTOMER", customerId);
      const [entries, pending] = await Promise.all([
        prisma.walletEntry.findMany({ where: { walletId: wallet.id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, kind: true, amount: true, balanceAfter: true, orderId: true, note: true, createdAt: true } }),
        prisma.walletTopup.findFirst({ where: { walletId: wallet.id, status: "PENDING" }, orderBy: { createdAt: "desc" }, select: { id: true, amount: true, phone: true, network: true, createdAt: true } }),
      ]);
      const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { phone: true } });
      res.set("Cache-Control", "no-store").json({
        enabled: on,
        test: on && !provider!.live,
        balance: wallet.balance,
        available: available(wallet),
        frozen: !!wallet.frozenAt,
        limits: { topupMin: settings.walletTopupMin, topupMax: settings.walletTopupMax, maxBalance: settings.walletMaxBalance },
        networks: NETWORKS.map((id) => ({ id, label: NETWORK_LABEL[id] })),
        suggestedPhone: customer ? (togoPhone(customer.phone) ?? "") : "",
        suggestedNetwork: customer ? guessNetwork(customer.phone) : null,
        pendingTopup: pending,
        entries,
      });
    } catch (e) {
      fail(res, e);
    }
  });

  // Recharge : la demande arrive sur le téléphone, le client valide avec son code secret mobile money.
  router.post("/wallet/topups", async (req, res) => {
    try {
      const customerId = await me(req);
      if (!provider) throw new WalletError(400, "Le solde Zedeka n'est pas encore disponible");
      const parsed = topupInput.safeParse(req.body);
      if (!parsed.success) throw new WalletError(400, "Montant, numéro ou réseau invalide");
      const phone = togoPhone(parsed.data.phone);
      if (!phone) throw new WalletError(400, "Numéro togolais invalide (8 chiffres)");
      const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, name: true } });
      const topup = await startTopup(prisma, provider, await getSettings(prisma), customer!, { amount: parsed.data.amount, phone, network: parsed.data.network });
      res.status(201).json({ id: topup.id, status: topup.status, amount: topup.amount, phone: topup.phone, network: topup.network });
    } catch (e) {
      fail(res, e);
    }
  });

  // État d'une recharge (relu chez le fournisseur tant qu'elle attend).
  router.get("/wallet/topups/:id", async (req, res) => {
    try {
      const customerId = await me(req);
      const wallet = await walletOf(prisma, "CUSTOMER", customerId);
      let topup = await prisma.walletTopup.findFirst({ where: { id: String(req.params.id), walletId: wallet.id } });
      if (!topup) throw new WalletError(404, "Recharge introuvable");
      if (topup.status === "PENDING" && provider) topup = (await refreshTopup(prisma, provider, config.notifier, topup.id)) ?? topup;
      res.set("Cache-Control", "no-store").json({ id: topup.id, status: topup.status, amount: topup.amount, failure: topup.failure });
    } catch (e) {
      fail(res, e);
    }
  });

  // Payer une commande avec le solde : PIN du compte à chaque paiement (5 essais, puis 15 min de blocage).
  router.post("/orders/:code/pay-wallet", async (req, res) => {
    try {
      const customerId = await me(req);
      const parsed = payInput.safeParse(req.body);
      if (!parsed.success) throw new WalletError(400, "Code PIN à 4 chiffres");
      await verifyPin(prisma, customerId, parsed.data.pin);
      const order = await prisma.order.findUnique({
        where: { code: normalizeCode(String(req.params.code)) },
        select: { id: true, code: true, total: true, status: true, paymentStatus: true, customerId: true },
      });
      if (!order) throw new WalletError(404, "Commande introuvable");
      const entry = await payOrderFromWallet(prisma, config.notifier, await getSettings(prisma), customerId, order);
      const wallet = await walletOf(prisma, "CUSTOMER", customerId);
      res.status(201).json({ paid: true, amount: -entry.amount, balance: wallet.balance });
    } catch (e) {
      fail(res, e);
    }
  });

  return router;
}

// Même compteur que la connexion : un essai est réservé avant la comparaison, des essais en rafale ne contournent pas
// le blocage.
export async function verifyPin(prisma: PrismaClient, customerId: string, pin: string) {
  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, pinHash: true, pinAttempts: true, pinLockedUntil: true } });
  if (!customer?.pinHash) throw new WalletError(400, "Choisissez d'abord un code PIN dans votre profil");
  const reserved = await reservePinAttempt(customer, {
    clearExpired: (until) => prisma.customer.updateMany({ where: { id: customerId, pinLockedUntil: until }, data: { pinAttempts: 0, pinLockedUntil: null } }),
    bump: () => prisma.customer.update({ where: { id: customerId }, data: { pinAttempts: { increment: 1 } }, select: { pinAttempts: true, pinLockedUntil: true } }),
    lock: () => prisma.customer.update({ where: { id: customerId }, data: { pinAttempts: 0, pinLockedUntil: new Date(Date.now() + PIN_LOCK_MS) } }),
  });
  if (!reserved.ok) throw new WalletError(429, `Trop d'essais. Réessayez dans ${reserved.minutes} min.`);
  if (!(await checkPin(pin, customer.pinHash))) {
    if (reserved.attempts >= PIN_MAX_ATTEMPTS) {
      await prisma.customer.update({ where: { id: customerId }, data: { pinAttempts: 0, pinLockedUntil: new Date(Date.now() + PIN_LOCK_MS) } });
      throw new WalletError(429, "Trop d'essais. Réessayez dans 15 min.");
    }
    throw new WalletError(400, "Code PIN incorrect");
  }
  await prisma.customer.update({ where: { id: customerId }, data: { pinAttempts: 0, pinLockedUntil: null } });
}
