import { useEffect, useState } from "react";
import { API_URL, type MobileNetwork } from "@/lib/api";
import { getSession } from "@/lib/customer";
import { tr } from "@/lib/i18n";

// Solde Zedeka (backend/PORTEFEUILLE.md). Le client recharge par mobile money et paie ses commandes avec son PIN.
// Il ne retire jamais d'argent. Les pros (restaurant, marchand, livreur) voient leur solde et le bouton « Retirer ».

export type WalletEntry = { id: string; kind: string; amount: number; heldDelta?: number; balanceAfter: number | null; orderId: string | null; note: string | null; createdAt: string };
export type CustomerWallet = {
  enabled: boolean;
  test: boolean;
  balance: number;
  available: number;
  frozen: boolean;
  limits: { topupMin: number; topupMax: number; maxBalance: number };
  networks: { id: MobileNetwork; label: string }[];
  suggestedPhone: string;
  suggestedNetwork: MobileNetwork | null;
  pendingTopup: { id: string; amount: number; phone: string; network: MobileNetwork; createdAt: string } | null;
  entries: WalletEntry[];
};
export type Topup = { id: string; status: "PENDING" | "APPROVED" | "DECLINED" | "EXPIRED"; amount: number; failure?: string | null };

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const session = getSession();
  const res = await fetch(`${API_URL}/api${path}`, {
    method: init.method ?? "GET",
    cache: "no-store",
    headers: { ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(session ? { Authorization: `Bearer ${session.token}` } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? tr("L'envoi n'a pas abouti."));
  return body as T;
}

export const readWallet = () => call<CustomerWallet>("/wallet");
export const startTopup = (amount: number, phone: string, network: MobileNetwork) => call<Topup>("/wallet/topups", { method: "POST", body: { amount, phone, network } });
export const readTopup = (id: string) => call<Topup>(`/wallet/topups/${encodeURIComponent(id)}`);
export const payWithWallet = (code: string, pin: string) => call<{ paid: boolean; amount: number; balance: number }>(`/orders/${encodeURIComponent(code)}/pay-wallet`, { method: "POST", body: { pin } });

// Le solde n'apparaît qu'une fois ouvert par la direction (après l'accord de SEMOA).
export function useCustomerWallet() {
  const [wallet, setWallet] = useState<CustomerWallet | null>(null);
  useEffect(() => {
    if (!getSession()) return;
    readWallet().then(setWallet).catch(() => setWallet(null));
  }, []);
  return wallet;
}

// Libellé d'un mouvement, vu par son titulaire.
export const ENTRY_LABEL: Record<string, string> = {
  TOPUP: "Recharge du solde",
  PAYMENT: "Paiement",
  REFUND: "Remboursement",
  SALE: "Vente (bloquée jusqu'à la livraison)",
  RELEASE: "Livrée : disponible",
  REVERSAL: "Annulation",
  EARNING: "Gain de course",
  PAYOUT: "Retrait d'argent",
  PAYOUT_BACK: "Retrait non parti, recrédité",
  ADJUST: "Correction Zedeka",
};

export type ProWallet = {
  enabled: boolean;
  balance: number;
  held: number;
  available: number;
  frozen: boolean;
  payoutPhone: string | null;
  payoutMin: number;
  payoutsPerDay: number;
  entries: WalletEntry[];
  payouts: { id: string; amount: number; phone: string; status: "PENDING" | "SENT" | "FAILED" | "UNKNOWN"; failure: string | null; createdAt: string; sentAt: string | null }[];
};
