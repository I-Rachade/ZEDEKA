import { type Request, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "../notify.js";
import { normalizeCode } from "../pricing.js";
import { RECEIPT_KEY_HEADER } from "../receipt.js";
import { ownsOrder } from "../receiptAccess.js";
import { getSettings } from "../util.js";
import { linkedCustomerId } from "./customer.js";
import { guessNetwork, NETWORK_LABEL, NETWORKS, type PaymentProvider, ProviderError, togoPhone } from "../payments/provider.js";
import { applyCollect, applyTransfer, PaymentRuleError, refreshPayment, startPayment } from "../payments/service.js";
import { refreshTopup } from "../walletCustomer.js";
import { refreshPayout } from "../walletPayout.js";

// Paiement mobile money côté client (page de suivi) et notifications du fournisseur.
// Sans fournisseur configuré (secrets absents) ou réglage « mobile money » coupé : rien n'est proposé.

type Config = { secret: string; notifier: Notifier; provider: PaymentProvider | null };

const payInput = z.object({ phone: z.string().min(8).max(20), network: z.enum(NETWORKS) });

export function paymentsRouter(prisma: PrismaClient, config: Config) {
  const router = Router();
  const { provider } = config;

  const enabled = async () => !!provider && (await getSettings(prisma)).mobileMoneyEnabled;

  async function ownOrder(req: Request) {
    const order = await prisma.order.findUnique({
      where: { code: normalizeCode(String(req.params.code)) },
      select: { id: true, code: true, total: true, status: true, paymentMethod: true, paymentStatus: true, customerName: true, customerPhone: true, customerId: true, receiptKeyHash: true },
    });
    if (!order) throw new PaymentRuleError(404, "Commande introuvable");
    const who = order.customerId ? await linkedCustomerId(prisma, req, config.secret) : null;
    if (!ownsOrder(order, who, req.get(RECEIPT_KEY_HEADER))) throw new PaymentRuleError(403, "Payez depuis le compte ou le téléphone qui a commandé");
    return order;
  }

  const fail = (res: import("express").Response, e: unknown) => {
    if (e instanceof PaymentRuleError) res.status(e.status).json({ error: e.message });
    else throw e;
  };

  // Ce que la caisse et le suivi affichent.
  router.get("/payments/options", async (_req, res) => {
    const on = await enabled();
    res.json({ enabled: on, test: on && !provider!.live, networks: on ? NETWORKS.map((id) => ({ id, label: NETWORK_LABEL[id] })) : [] });
  });

  // État du paiement d'une commande (vérifié auprès du fournisseur s'il est en attente).
  router.get("/orders/:code/payment", async (req, res) => {
    try {
      const order = await ownOrder(req);
      let last = await prisma.mobilePayment.findFirst({ where: { orderId: order.id }, orderBy: { createdAt: "desc" } });
      if (last?.status === "PENDING" && provider) last = await refreshPayment(prisma, provider, config.notifier, last.id);
      const paid = (await prisma.order.findUnique({ where: { id: order.id }, select: { paymentStatus: true, paymentMethod: true } }))!;
      res.set("Cache-Control", "no-store").json({
        enabled: await enabled(),
        test: !!provider && !provider.live,
        paymentMethod: paid.paymentMethod,
        paid: paid.paymentStatus === "PAID",
        total: order.total,
        suggestedPhone: togoPhone(order.customerPhone) ?? "",
        suggestedNetwork: guessNetwork(order.customerPhone),
        last: last ? { status: last.status, network: last.network, phone: last.phone, amount: last.amount, at: last.createdAt, failure: last.failure } : null,
      });
    } catch (e) {
      fail(res, e);
    }
  });

  // Le client demande à payer : la demande arrive sur son téléphone, il valide avec son code secret.
  router.post("/orders/:code/pay", async (req, res) => {
    try {
      if (!provider || !(await enabled())) throw new PaymentRuleError(400, "Le paiement mobile money n'est pas encore disponible : payez en espèces à la livraison.");
      const parsed = payInput.safeParse(req.body);
      if (!parsed.success) throw new PaymentRuleError(400, "Numéro ou réseau invalide");
      const phone = togoPhone(parsed.data.phone);
      if (!phone) throw new PaymentRuleError(400, "Numéro togolais invalide (8 chiffres)");
      const order = await ownOrder(req);
      const payment = await startPayment(prisma, provider, order, { phone, network: parsed.data.network });
      res.status(201).json({ status: payment.status, network: payment.network, phone: payment.phone, amount: payment.amount });
    } catch (e) {
      fail(res, e);
    }
  });

  // Notifications du fournisseur (corps brut, signature vérifiée). L'état est relu chez le fournisseur avant
  // d'être appliqué : une notification ne fait que déclencher la vérification.
  router.post("/payments/webhook/:provider", async (req, res) => {
    if (!provider || req.params.provider !== provider.name) {
      res.status(404).json({ error: "Inconnu" });
      return;
    }
    const raw = typeof req.body === "string" ? req.body : "";
    let event;
    try {
      event = await provider.parseWebhook(raw, { "x-fedapay-signature": req.get("x-fedapay-signature") });
    } catch (e) {
      if (e instanceof ProviderError || e instanceof SyntaxError) {
        res.status(400).json({ error: "Notification refusée" });
        return;
      }
      throw e;
    }
    if (event?.kind === "COLLECT") {
      const payment = await prisma.mobilePayment.findFirst({ where: { provider: provider.name, providerRef: event.providerRef } });
      if (payment) {
        const status = await provider.collectStatus(event.providerRef).catch(() => null);
        if (status) await applyCollect(prisma, config.notifier, payment.id, status);
      } else {
        // Recharge du solde Zedeka (src/walletCustomer.ts) : même relecture chez le fournisseur avant le crédit.
        const topup = await prisma.walletTopup.findFirst({ where: { provider: provider.name, providerRef: event.providerRef } });
        if (topup) await refreshTopup(prisma, provider, config.notifier, topup.id);
      }
    } else if (event?.kind === "TRANSFER") {
      const transfer = await prisma.mobileTransfer.findFirst({ where: { provider: provider.name, providerRef: event.providerRef } });
      if (transfer) {
        const r = await provider.transferStatus(event.providerRef).catch(() => null);
        if (r) await applyTransfer(prisma, config.notifier, transfer.id, r.status, r.detail);
      } else {
        // Retrait du solde d'un pro (src/walletPayout.ts) : relu chez le fournisseur avant d'être tranché.
        const payout = await prisma.walletPayout.findFirst({ where: { provider: provider.name, providerRef: event.providerRef } });
        if (payout) await refreshPayout(prisma, provider, config.notifier, payout.id);
      }
    }
    res.json({ ok: true });
  });

  return router;
}
