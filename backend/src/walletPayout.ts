import type { PrismaClient, WalletConfig } from "@prisma/client";
import type { Notifier } from "./notify.js";
import { guessNetwork, type Network, type PaymentProvider, ProviderError, togoPhone, type TransferStatus } from "./payments/provider.js";
import { formatFcfa } from "./pricing.js";
import { available, type OwnerType, postEntry, walletOf, WalletError } from "./wallet.js";

// Bouton « Retirer » des restaurants, marchands et livreurs (PORTEFEUILLE.md §10). Jamais pour un client.
//
// 1. Vers le numéro de reversement enregistré seulement ; numéro changé depuis moins de 24 h : refusé.
// 2. Débit PAYOUT:<retrait> AVANT l'envoi : l'argent ne peut pas partir deux fois.
// 3. Refus net du fournisseur : PAYOUT_BACK recrédite. Pas de réponse nette (coupure) : état inconnu, rien n'est
//    recrédité tant que le fournisseur ou le directeur n'a pas tranché.
// 4. Un retrait en cours à la fois (index unique de la base), plafond de retraits par jour.

export const PHONE_CHANGE_LOCK_MS = 24 * 3_600_000;
const OPEN = ["PENDING", "UNKNOWN"];

export type PayoutOwner = {
  type: Exclude<OwnerType, "CUSTOMER">;
  id: string;
  name: string;
  phone: string | null; // numéro de reversement enregistré
  phoneChangedAt: Date | null;
};

type PayoutSettings = Pick<WalletConfig, "walletSplitEnabled" | "walletPayoutMin" | "walletDailyPayoutCount">;

const startOfDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())); // Lomé = UTC

export async function startPayout(
  prisma: PrismaClient,
  provider: PaymentProvider | null,
  notifier: Notifier | null,
  settings: PayoutSettings,
  owner: PayoutOwner,
  input: { amount: number; network?: Network | null; requestedBy: string },
  now = new Date(),
) {
  if (!settings.walletSplitEnabled || !provider) throw new WalletError(400, "Les retraits ne sont pas encore ouverts");
  const { amount } = input;
  if (!Number.isInteger(amount) || amount < settings.walletPayoutMin) throw new WalletError(400, `Retrait minimum : ${formatFcfa(settings.walletPayoutMin)}`);
  const phone = owner.phone ? togoPhone(owner.phone) : null;
  if (!phone) throw new WalletError(400, "Aucun numéro mobile money enregistré pour les retraits. Demandez à Zedeka de l'ajouter.");
  if (owner.phoneChangedAt && now.getTime() - owner.phoneChangedAt.getTime() < PHONE_CHANGE_LOCK_MS) {
    const hours = Math.ceil((PHONE_CHANGE_LOCK_MS - (now.getTime() - owner.phoneChangedAt.getTime())) / 3_600_000);
    throw new WalletError(409, `Numéro de retrait changé récemment : retraits possibles dans ${hours} h (sécurité).`);
  }
  const wallet = await walletOf(prisma, owner.type, owner.id);
  if (wallet.frozenAt) throw new WalletError(409, "Ce solde est bloqué. Contactez Zedeka.");
  const [open, today] = await Promise.all([
    prisma.walletPayout.count({ where: { walletId: wallet.id, status: { in: OPEN } } }),
    prisma.walletPayout.count({ where: { walletId: wallet.id, createdAt: { gte: startOfDay(now) }, status: { not: "FAILED" } } }),
  ]);
  if (open) throw new WalletError(409, "Un retrait est déjà en cours. Attendez sa confirmation.");
  if (today >= settings.walletDailyPayoutCount) throw new WalletError(429, `${settings.walletDailyPayoutCount} retraits par jour au plus. Réessayez demain.`);
  if (available(wallet) < amount) throw new WalletError(409, `Solde disponible insuffisant : ${formatFcfa(available(wallet))}`);

  const network = input.network ?? guessNetwork(phone);
  if (!network) throw new WalletError(400, "Choisissez le réseau du numéro (Mixx ou Flooz)");
  let payout;
  try {
    payout = await prisma.walletPayout.create({
      data: { walletId: wallet.id, provider: provider.name, network, phone, name: owner.name, amount, requestedBy: input.requestedBy, createdAt: now },
    });
  } catch {
    throw new WalletError(409, "Un retrait est déjà en cours. Attendez sa confirmation.");
  }
  // Débit d'abord. Refusé (solde insuffisant entre-temps, gel) : le retrait est marqué échoué, rien n'est envoyé.
  try {
    await postEntry(prisma, { walletId: wallet.id, kind: "PAYOUT", amount: -amount, key: `PAYOUT:${payout.id}`, payoutId: payout.id, note: `Retrait vers ${phone}`, createdBy: input.requestedBy });
  } catch (e) {
    await prisma.walletPayout.update({ where: { id: payout.id }, data: { status: "FAILED", failure: e instanceof Error ? e.message.slice(0, 200) : "Débit refusé" } });
    throw e;
  }

  let createdRef: string | null = null;
  try {
    const r = await provider.transfer({
      reference: payout.id,
      amount,
      phone,
      network,
      name: owner.name,
      description: "Retrait solde Zedeka",
      onCreated: async (ref) => {
        createdRef = ref;
        await prisma.walletPayout.update({ where: { id: payout.id }, data: { providerRef: ref } });
      },
    });
    if (r.providerRef !== createdRef) await prisma.walletPayout.update({ where: { id: payout.id }, data: { providerRef: r.providerRef } });
    void notifier?.staff("FINANCE", { title: `Retrait du solde : ${owner.name}`, body: `${formatFcfa(amount)} vers ${phone}`, url: "/admin/portefeuilles", tag: `wallet-payout-${payout.id}` });
    return (await applyPayout(prisma, notifier, payout.id, r.status, r.detail, now))!;
  } catch (e) {
    if (e instanceof WalletError) throw e;
    const message = e instanceof ProviderError ? e.message : "Service de paiement injoignable";
    const ref = createdRef ?? (e instanceof ProviderError ? (e.providerRef ?? null) : null);
    if (ref && !(e instanceof ProviderError && e.definite)) {
      await prisma.walletPayout.update({ where: { id: payout.id }, data: { status: "UNKNOWN", providerRef: ref, failure: message.slice(0, 200) } });
      void notifier?.staff("FINANCE", { title: `Retrait à vérifier : ${owner.name}`, body: `${formatFcfa(amount)} · ${message}`, url: "/admin/portefeuilles", tag: `wallet-payout-${payout.id}` });
      throw new WalletError(502, "Retrait en cours de vérification. Ne refaites pas de retrait, Zedeka confirme sous peu.");
    }
    await failPayout(prisma, payout.id, message);
    throw new WalletError(502, `Retrait refusé par l'opérateur : ${message}. Votre solde est recrédité.`);
  }
}

// Échec net : retrait marqué échoué, puis recrédit (clé PAYOUT_BACK:<retrait>, une seule fois).
async function failPayout(prisma: PrismaClient, payoutId: string, failure: string) {
  const p = await prisma.walletPayout.findUnique({ where: { id: payoutId } });
  if (!p) return null;
  if (OPEN.includes(p.status)) await prisma.walletPayout.updateMany({ where: { id: p.id, status: { in: OPEN } }, data: { status: "FAILED", failure: failure.slice(0, 200) } });
  const debited = await prisma.walletEntry.findUnique({ where: { key: `PAYOUT:${p.id}` }, select: { id: true } });
  if (debited) {
    await postEntry(prisma, { walletId: p.walletId, kind: "PAYOUT_BACK", amount: p.amount, key: `PAYOUT_BACK:${p.id}`, payoutId: p.id, note: "Retrait non parti", createdBy: "Zedeka" });
  }
  return prisma.walletPayout.findUnique({ where: { id: p.id } });
}

export async function applyPayout(prisma: PrismaClient, notifier: Notifier | null, payoutId: string, status: TransferStatus, detail?: string, now = new Date()) {
  const p = await prisma.walletPayout.findUnique({ where: { id: payoutId } });
  if (!p || !OPEN.includes(p.status) || status === "PENDING") return p;
  if (status === "FAILED") {
    void notifier?.staff("FINANCE", { title: `Retrait échoué : ${p.name}`, body: `${formatFcfa(p.amount)} recrédité · ${detail ?? "échec chez l'opérateur"}`, url: "/admin/portefeuilles", tag: `wallet-payout-${p.id}` });
    return failPayout(prisma, p.id, detail ?? "Échec chez l'opérateur");
  }
  await prisma.walletPayout.updateMany({ where: { id: p.id, status: { in: OPEN } }, data: { status: "SENT", sentAt: now } });
  return prisma.walletPayout.findUnique({ where: { id: p.id } });
}

export async function refreshPayout(prisma: PrismaClient, provider: PaymentProvider, notifier: Notifier | null, payoutId: string, now = new Date()) {
  const p = await prisma.walletPayout.findUnique({ where: { id: payoutId } });
  if (!p || !OPEN.includes(p.status) || !p.providerRef || p.provider !== provider.name) return p;
  const r = await provider.transferStatus(p.providerRef).catch(() => null);
  return r ? applyPayout(prisma, notifier, p.id, r.status, r.detail, now) : p;
}

// Le directeur tranche un retrait à l'état inconnu, après contrôle sur le compte du fournisseur (§12).
export async function resolvePayout(prisma: PrismaClient, payoutId: string, sent: boolean, by: string, reason: string, now = new Date()) {
  const p = await prisma.walletPayout.findUnique({ where: { id: payoutId } });
  if (!p) throw new WalletError(404, "Retrait introuvable");
  if (p.status !== "UNKNOWN") throw new WalletError(409, "Seul un retrait à l'état inconnu se tranche à la main");
  if (sent) {
    await prisma.walletPayout.updateMany({ where: { id: p.id, status: "UNKNOWN" }, data: { status: "SENT", sentAt: now, failure: `Parti (vérifié par ${by}) : ${reason}`.slice(0, 200) } });
    return prisma.walletPayout.findUnique({ where: { id: p.id } });
  }
  return failPayout(prisma, p.id, `Non parti (vérifié par ${by}) : ${reason}`);
}

// Rattrapage (chaque minute) : retraits en cours relus chez le fournisseur ; échecs pas encore recrédités ; retrait
// resté sans référence du fournisseur (coupure avant sa réponse) : à vérifier par la direction.
export async function sweepPayouts(prisma: PrismaClient, provider: PaymentProvider | null, notifier: Notifier | null, now = new Date()) {
  const open = await prisma.walletPayout.findMany({ where: { status: { in: OPEN } }, select: { id: true, providerRef: true, createdAt: true, status: true }, take: 100 });
  for (const p of open) {
    if (p.providerRef && provider) await refreshPayout(prisma, provider, notifier, p.id, now);
    else if (!p.providerRef && p.status === "PENDING" && now.getTime() - p.createdAt.getTime() > 10 * 60_000) {
      await prisma.walletPayout.updateMany({ where: { id: p.id, status: "PENDING", providerRef: null }, data: { status: "UNKNOWN", failure: "Pas de réponse du fournisseur : à vérifier" } });
    }
  }
  const failed = await prisma.walletPayout.findMany({ where: { status: "FAILED", createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, select: { id: true }, take: 200 });
  if (!failed.length) return;
  const keys = failed.flatMap((f) => [`PAYOUT:${f.id}`, `PAYOUT_BACK:${f.id}`]);
  const done = new Set((await prisma.walletEntry.findMany({ where: { key: { in: keys } }, select: { key: true } })).map((e) => e.key));
  for (const f of failed) if (done.has(`PAYOUT:${f.id}`) && !done.has(`PAYOUT_BACK:${f.id}`)) await failPayout(prisma, f.id, "Échec");
}
