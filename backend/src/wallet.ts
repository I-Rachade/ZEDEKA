import type { PrismaClient, WalletEntry } from "@prisma/client";
import type { Notifier } from "./notify.js";
import { formatFcfa } from "./pricing.js";

// Portefeuille Zedeka (PORTEFEUILLE.md). Ce module est le SEUL à écrire dans le journal. Il ne touche jamais au solde :
// les déclencheurs de la migration 0129 l'appliquent dans la même instruction que la ligne, refusent un disponible
// négatif, un solde gelé ou un mouvement qui ne va pas avec le titulaire, et rendent le journal non modifiable.

// Fournisseur noté sur les paiements de commande faits avec le solde (MobilePayment.provider).
export const WALLET_PROVIDER = "wallet";

export const OWNER_TYPES = ["CUSTOMER", "RESTAURANT", "MERCHANT", "DRIVER"] as const;
export type OwnerType = (typeof OWNER_TYPES)[number];
export const ENTRY_KINDS = ["TOPUP", "PAYMENT", "REFUND", "SALE", "RELEASE", "REVERSAL", "EARNING", "PAYOUT", "PAYOUT_BACK", "ADJUST"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

// Refus posés par la base (RAISE dans les déclencheurs), traduits pour l'écran.
const DB_REFUSALS = {
  WALLET_INSUFFICIENT: "Solde disponible insuffisant",
  WALLET_FROZEN: "Ce solde est bloqué. Contactez Zedeka.",
  WALLET_HELD: "Montant bloqué insuffisant",
  WALLET_KIND: "Mouvement non permis sur ce solde",
  WALLET_MISSING: "Solde introuvable",
} as const;
export type WalletRefusal = keyof typeof DB_REFUSALS;

export class WalletError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: WalletRefusal,
  ) {
    super(message);
  }
}

// Le texte du RAISE arrive selon l'adaptateur dans le message ou dans meta.driverAdapterError.cause.originalMessage
// (Prisma le classe alors en P2003, « clé étrangère »).
export function refusalOf(e: unknown): WalletRefusal | null {
  const err = e as { message?: string; cause?: unknown; meta?: unknown };
  let text = `${err?.message ?? String(e)} ${String(err?.cause ?? "")}`;
  try {
    text += ` ${JSON.stringify(err?.meta ?? "")}`;
  } catch {
    // meta non sérialisable : le message suffit
  }
  return (Object.keys(DB_REFUSALS) as WalletRefusal[]).find((k) => text.includes(k)) ?? null;
}

const isUniqueViolation = (e: unknown) => (e as { code?: string }).code === "P2002" || /UNIQUE constraint failed/.test(String((e as Error)?.message ?? ""));

// Solde du titulaire, créé à la première demande. Deux créations en même temps : la seconde relit la première.
export async function walletOf(prisma: PrismaClient, ownerType: OwnerType, ownerId: string) {
  const found = await prisma.wallet.findUnique({ where: { ownerType_ownerId: { ownerType, ownerId } } });
  if (found) return found;
  try {
    return await prisma.wallet.create({ data: { ownerType, ownerId } });
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    return prisma.wallet.findUniqueOrThrow({ where: { ownerType_ownerId: { ownerType, ownerId } } });
  }
}

export type EntryInput = {
  walletId: string;
  kind: EntryKind;
  amount: number;
  heldDelta?: number;
  key: string;
  orderId?: string | null;
  topupId?: string | null;
  payoutId?: string | null;
  note?: string | null;
  createdBy?: string | null;
};

// Écrit un mouvement. Idempotent : la même clé renvoie la ligne déjà écrite (created: false), sans rien débiter ni
// créditer une seconde fois. Un refus de la base devient une WalletError avec un message clair.
export async function postEntry(prisma: PrismaClient, input: EntryInput): Promise<{ entry: WalletEntry; created: boolean }> {
  if (!Number.isInteger(input.amount) || !Number.isInteger(input.heldDelta ?? 0)) throw new WalletError(400, "Montant invalide");
  const existing = await prisma.walletEntry.findUnique({ where: { key: input.key } });
  if (existing) return { entry: sameEntry(existing, input), created: false };
  try {
    const entry = await prisma.walletEntry.create({
      data: {
        walletId: input.walletId,
        kind: input.kind,
        amount: input.amount,
        heldDelta: input.heldDelta ?? 0,
        key: input.key,
        orderId: input.orderId ?? null,
        topupId: input.topupId ?? null,
        payoutId: input.payoutId ?? null,
        note: input.note ?? null,
        createdBy: input.createdBy ?? null,
      },
    });
    return { entry, created: true };
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await prisma.walletEntry.findUnique({ where: { key: input.key } });
      if (again) return { entry: sameEntry(again, input), created: false };
    }
    const refusal = refusalOf(e) ?? (await refusalFromState(prisma, input));
    if (refusal) throw new WalletError(refusal === "WALLET_MISSING" ? 404 : 409, DB_REFUSALS[refusal], refusal);
    throw e;
  }
}

// Refus sans texte lisible (adaptateur qui le perd) : la cause est retrouvée d'après le solde, avec les règles des
// déclencheurs. Rien n'a été écrit dans ce cas.
async function refusalFromState(prisma: PrismaClient, input: EntryInput): Promise<WalletRefusal | null> {
  const w = await prisma.wallet.findUnique({ where: { id: input.walletId } }).catch(() => null);
  if (!w) return "WALLET_MISSING";
  const held = input.heldDelta ?? 0;
  if (w.frozenAt && ["TOPUP", "PAYMENT", "SALE", "EARNING", "PAYOUT"].includes(input.kind)) return "WALLET_FROZEN";
  if (w.held + held < 0) return "WALLET_HELD";
  if (w.balance + input.amount < w.held + held) return "WALLET_INSUFFICIENT";
  return null;
}

// Une clé déjà prise par un autre mouvement (autre solde, autre montant) est une erreur de programmation : on refuse
// plutôt que de faire croire que le mouvement demandé est fait.
function sameEntry(entry: WalletEntry, input: EntryInput): WalletEntry {
  if (entry.walletId !== input.walletId || entry.kind !== input.kind || entry.amount !== input.amount || entry.heldDelta !== (input.heldDelta ?? 0)) {
    throw new WalletError(409, "Mouvement déjà enregistré avec d'autres valeurs");
  }
  return entry;
}

export const available = (w: { balance: number; held: number }) => w.balance - w.held;

// ——— Gel ———

export async function freezeWallet(prisma: PrismaClient, walletId: string, reason: string, by: string, now = new Date()) {
  await prisma.wallet.updateMany({ where: { id: walletId, frozenAt: null }, data: { frozenAt: now, frozenReason: reason.slice(0, 200), frozenBy: by } });
  return prisma.wallet.findUnique({ where: { id: walletId } });
}

export const MISMATCH_REASON = "Écart de calcul";

// Dégel : refusé tant que le solde ne correspond pas à son journal.
export async function unfreezeWallet(prisma: PrismaClient, walletId: string) {
  const w = await prisma.wallet.findUnique({ where: { id: walletId } });
  if (!w) throw new WalletError(404, "Solde introuvable");
  const check = await ledgerTotals(prisma, walletId);
  if (check.balance !== w.balance || check.held !== w.held) throw new WalletError(409, "Le solde ne correspond pas à son journal : à corriger avant de débloquer");
  await prisma.wallet.update({ where: { id: walletId }, data: { frozenAt: null, frozenReason: null, frozenBy: null } });
  return prisma.wallet.findUnique({ where: { id: walletId } });
}

// ——— Rapprochement (PORTEFEUILLE.md §13) ———

async function ledgerTotals(prisma: PrismaClient, walletId: string) {
  const s = await prisma.walletEntry.aggregate({ where: { walletId }, _sum: { amount: true, heldDelta: true } });
  return { balance: s._sum.amount ?? 0, held: s._sum.heldDelta ?? 0 };
}

// Chaque heure : chaque solde doit être égal à la somme de son journal. Écart : solde gelé et alerte FINANCE.
export async function reconcileWallets(prisma: PrismaClient, notifier: Notifier | null, now = new Date()) {
  const [wallets, sums] = await Promise.all([
    prisma.wallet.findMany({ select: { id: true, ownerType: true, ownerId: true, balance: true, held: true, frozenReason: true } }),
    prisma.walletEntry.groupBy({ by: ["walletId"], _sum: { amount: true, heldDelta: true } }),
  ]);
  const byWallet = new Map(sums.map((s) => [s.walletId, { balance: s._sum.amount ?? 0, held: s._sum.heldDelta ?? 0 }]));
  const mismatched: string[] = [];
  for (const w of wallets) {
    const ledger = byWallet.get(w.id) ?? { balance: 0, held: 0 };
    if (ledger.balance === w.balance && ledger.held === w.held) continue;
    mismatched.push(w.id);
    await freezeWallet(prisma, w.id, MISMATCH_REASON, "Contrôle automatique", now);
    void notifier?.staff("FINANCE", {
      title: "Portefeuille gelé : écart de calcul",
      body: `${w.ownerType} ${w.ownerId} : solde ${formatFcfa(w.balance)}, journal ${formatFcfa(ledger.balance)}`,
      url: "/admin/portefeuilles",
      tag: `wallet-mismatch-${w.id}`,
    });
  }
  return { checked: wallets.length, mismatched };
}

// Réglages du solde (ligne unique, créée par la migration ; recréée si elle manque).
export async function getWalletConfig(prisma: PrismaClient) {
  return (await prisma.walletConfig.findUnique({ where: { id: 1 } })) ?? prisma.walletConfig.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}
