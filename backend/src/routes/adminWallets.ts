import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "../notify.js";
import { formatFcfa } from "../pricing.js";
import { isDeputy, isDirector, staffName } from "../team.js";
import { available, freezeWallet, OWNER_TYPES, postEntry, unfreezeWallet, WalletError, getWalletConfig } from "../wallet.js";
import { resolvePayout } from "../walletPayout.js";
import { HttpError, write } from "./adminWrite.js";

// Page « Portefeuilles » de l'admin (PORTEFEUILLE.md §12).
// - Lecture : directeur, adjoint, comptable (team.ts).
// - Correction (crédit ou débit) : directeur seul, motif, clé d'idempotence, plafond, alerte.
// - Geler : directeur ou adjoint, motif. Dégeler : directeur seul, refusé tant qu'un écart existe.
// - Trancher un retrait à l'état inconnu : directeur seul, après contrôle sur le compte du fournisseur.

type Config = { notifier: Notifier };

const asHttp = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof WalletError) throw new HttpError(e.status, e.message);
    throw e;
  }
};

export function adminWalletsRouter(prisma: PrismaClient, config: Config) {
  const router = Router();

  // Réglages du solde (§11) : sous /settings, donc directeur seul (team.ts) ; vérifié aussi ici.
  router.get("/settings/wallet", async (_req, res) => {
    res.set("Cache-Control", "no-store").json(await getWalletConfig(prisma));
  });
  router.patch(
    "/settings/wallet",
    write(
      z.object({
        // Coupé tant que SEMOA n'a pas dit oui par écrit et que la sandbox n'est pas passée.
        walletEnabled: z.boolean(),
        walletSplitEnabled: z.boolean(),
        walletTopupMin: z.number().int().min(100).max(1_000_000),
        walletTopupMax: z.number().int().min(100).max(2_000_000),
        walletMaxBalance: z.number().int().min(1000).max(2_000_000),
        walletDailyTopupMax: z.number().int().min(1000).max(2_000_000),
        walletDailyTopupCount: z.number().int().min(1).max(50),
        walletPayoutMin: z.number().int().min(100).max(1_000_000),
        walletDailyPayoutCount: z.number().int().min(1).max(20),
        walletAdjustMax: z.number().int().min(100).max(1_000_000),
      }),
      async (data, _id, res) => {
        if (!isDirector(res)) throw new HttpError(403, "Réglages du solde : directeur seul");
        const before = await getWalletConfig(prisma);
        // Première ouverture de la part des pros : date gardée, les gains livreurs passent au solde à partir d'elle.
        const since = data.walletSplitEnabled && !before.walletSplitSince ? { walletSplitSince: new Date() } : {};
        return prisma.walletConfig.update({ where: { id: 1 }, data: { ...data, ...since } });
      },
      { partial: true },
    ),
  );

  // Liste : soldes, totaux par titulaire, retraits à trancher, recharges du jour.
  router.get("/wallets", async (req, res) => {
    const type = OWNER_TYPES.find((t) => t === req.query.type);
    const [wallets, totals, unknown, pending] = await Promise.all([
      prisma.wallet.findMany({ where: type ? { ownerType: type } : {}, orderBy: { balance: "desc" }, take: 200 }),
      prisma.wallet.groupBy({ by: ["ownerType"], _sum: { balance: true, held: true }, _count: { _all: true } }),
      prisma.walletPayout.findMany({ where: { status: { in: ["UNKNOWN", "PENDING"] } }, orderBy: { createdAt: "asc" }, take: 50 }),
      prisma.walletTopup.count({ where: { status: "PENDING" } }),
    ]);
    const names = await ownerNames(prisma, wallets);
    res.set("Cache-Control", "no-store").json({
      wallets: wallets.map((w) => ({ ...w, available: available(w), ownerName: names.get(`${w.ownerType}:${w.ownerId}`) ?? "—" })),
      totals: totals.map((t) => ({ ownerType: t.ownerType, count: t._count._all, balance: t._sum.balance ?? 0, held: t._sum.held ?? 0 })),
      openPayouts: unknown,
      pendingTopups: pending,
    });
  });

  // Détail : journal complet (200 dernières lignes), recharges et retraits.
  router.get("/wallets/:id", async (req, res) => {
    const wallet = await prisma.wallet.findUnique({ where: { id: req.params.id } });
    if (!wallet) {
      res.status(404).json({ error: "Solde introuvable" });
      return;
    }
    const [entries, topups, payouts, names] = await Promise.all([
      prisma.walletEntry.findMany({ where: { walletId: wallet.id }, orderBy: { createdAt: "desc" }, take: 200 }),
      prisma.walletTopup.findMany({ where: { walletId: wallet.id }, orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.walletPayout.findMany({ where: { walletId: wallet.id }, orderBy: { createdAt: "desc" }, take: 50 }),
      ownerNames(prisma, [wallet]),
    ]);
    res.set("Cache-Control", "no-store").json({ wallet: { ...wallet, available: available(wallet), ownerName: names.get(`${wallet.ownerType}:${wallet.ownerId}`) ?? "—" }, entries, topups, payouts });
  });

  // Correction : directeur seul. La clé vient de l'écran (un double clic ne corrige pas deux fois).
  router.post(
    "/wallets/:id/adjust",
    write(
      z.object({ amount: z.number().int().refine((n) => n !== 0, "Montant non nul"), note: z.string().trim().min(5, "Motif de 5 caractères au moins").max(200), idempotencyKey: z.string().min(8).max(80) }),
      async (data, id, res) => {
        if (!isDirector(res)) throw new HttpError(403, "Correction : directeur seul");
        const settings = await getWalletConfig(prisma);
        if (Math.abs(data.amount) > settings.walletAdjustMax) throw new HttpError(400, `Correction limitée à ${formatFcfa(settings.walletAdjustMax)}`);
        const by = staffName(res) ?? "Directeur";
        const { entry, created } = await asHttp(() => postEntry(prisma, { walletId: id, kind: "ADJUST", amount: data.amount, key: `ADJUST:${data.idempotencyKey}`, note: data.note, createdBy: by }));
        if (created) void config.notifier.staff("FINANCE", { title: "Correction d'un solde", body: `${data.amount > 0 ? "+" : ""}${formatFcfa(data.amount)} · ${data.note} · ${by}`, url: `/admin/portefeuilles/${id}`, tag: `wallet-adjust-${entry.id}` });
        return entry;
      },
    ),
  );

  router.post(
    "/wallets/:id/freeze",
    write(z.object({ reason: z.string().trim().min(5, "Motif de 5 caractères au moins").max(200) }), async (data, id, res) => {
      if (!isDirector(res) && !isDeputy(res)) throw new HttpError(403, "Geler : directeur ou adjoint");
      const by = staffName(res) ?? "Direction";
      const w = await freezeWallet(prisma, id, data.reason, by);
      void config.notifier.staff("FINANCE", { title: "Solde gelé", body: `${data.reason} · ${by}`, url: `/admin/portefeuilles/${id}`, tag: `wallet-freeze-${id}` });
      return w;
    }),
  );

  router.post(
    "/wallets/:id/unfreeze",
    write(z.object({ reason: z.string().trim().min(5, "Motif de 5 caractères au moins").max(200) }), async (_data, id, res) => {
      if (!isDirector(res)) throw new HttpError(403, "Dégeler : directeur seul");
      return asHttp(() => unfreezeWallet(prisma, id));
    }),
  );

  // Retrait à l'état inconnu : le directeur a vérifié sur le compte du fournisseur s'il est parti ou non.
  router.post(
    "/wallet-payouts/:id/resolve",
    write(z.object({ sent: z.boolean(), reason: z.string().trim().min(5, "Motif de 5 caractères au moins").max(200) }), async (data, id, res) => {
      if (!isDirector(res)) throw new HttpError(403, "Trancher un retrait : directeur seul");
      return asHttp(() => resolvePayout(prisma, id, data.sent, staffName(res) ?? "Directeur", data.reason));
    }),
  );

  return router;
}

async function ownerNames(prisma: PrismaClient, wallets: { ownerType: string; ownerId: string }[]) {
  const ids = (t: string) => wallets.filter((w) => w.ownerType === t).map((w) => w.ownerId);
  const [c, r, m, d] = await Promise.all([
    prisma.customer.findMany({ where: { id: { in: ids("CUSTOMER") } }, select: { id: true, name: true, phone: true } }),
    prisma.restaurant.findMany({ where: { id: { in: ids("RESTAURANT") } }, select: { id: true, name: true } }),
    prisma.merchant.findMany({ where: { id: { in: ids("MERCHANT") } }, select: { id: true, shopName: true } }),
    prisma.driver.findMany({ where: { id: { in: ids("DRIVER") } }, select: { id: true, name: true } }),
  ]);
  const names = new Map<string, string>();
  c.forEach((x) => names.set(`CUSTOMER:${x.id}`, x.name ? `${x.name} (${x.phone})` : x.phone));
  r.forEach((x) => names.set(`RESTAURANT:${x.id}`, x.name));
  m.forEach((x) => names.set(`MERCHANT:${x.id}`, x.shopName));
  d.forEach((x) => names.set(`DRIVER:${x.id}`, x.name));
  return names;
}
