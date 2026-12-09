// Paiement mobile money (décision du 9 décembre 2026) : le client paie sur le compte marchand de Zedeka (Mixx by Yas,
// ex-T-Money, ou Flooz de Moov), puis Zedeka reverse aux restaurants (relevés) et aux livreurs indépendants.
// Le fournisseur est interchangeable : FedaPay (agrégateur) pour commencer, l'API marchande directe de Yas plus tard.
// Tout le reste du code ne connaît que cette interface.

export const NETWORKS = ["MIXX", "FLOOZ"] as const;
export type Network = (typeof NETWORKS)[number];
export const NETWORK_LABEL: Record<Network, string> = { MIXX: "Mixx by Yas", FLOOZ: "Flooz" };

export type CollectStatus = "PENDING" | "APPROVED" | "DECLINED";
export type TransferStatus = "PENDING" | "SENT" | "FAILED";

export type CollectInput = {
  // Notre référence (id du paiement), renvoyée par le fournisseur dans ses notifications.
  reference: string;
  amount: number;
  phone: string; // +228XXXXXXXX
  network: Network;
  description: string;
  customerName: string;
};
export type TransferInput = { reference: string; amount: number; phone: string; network: Network; description: string; name: string };

export type ProviderResult<S> = { providerRef: string; status: S; detail?: string };

// Notification du fournisseur, une fois la signature vérifiée.
export type ProviderEvent =
  | { kind: "COLLECT"; providerRef: string; status: CollectStatus }
  | { kind: "TRANSFER"; providerRef: string; status: TransferStatus; detail?: string };

export interface PaymentProvider {
  readonly name: string;
  // « sandbox » : argent fictif, pour les essais.
  readonly live: boolean;
  collect(input: CollectInput): Promise<ProviderResult<CollectStatus>>;
  collectStatus(providerRef: string): Promise<CollectStatus>;
  transfer(input: TransferInput): Promise<ProviderResult<TransferStatus>>;
  transferStatus(providerRef: string): Promise<ProviderResult<TransferStatus>>;
  // Lève une erreur si la signature est fausse ; null pour un événement qui ne nous concerne pas.
  parseWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<ProviderEvent | null>;
}

export class ProviderError extends Error {}

// Numéro togolais au format attendu (+228 et 8 chiffres).
export function togoPhone(input: string): string | null {
  const digits = input.replace(/[^\d]/g, "").replace(/^00/, "");
  const local = digits.startsWith("228") ? digits.slice(3) : digits;
  return /^\d{8}$/.test(local) ? `+228${local}` : null;
}

// Réseau deviné d'après le préfixe : Yas (ex-Togocom) 70-73, 90-93 ; Moov 78-79, 96-99. À vérifier par le client.
export function guessNetwork(phone: string): Network | null {
  const p = togoPhone(phone);
  if (!p) return null;
  const two = p.slice(4, 6);
  if (["70", "71", "72", "73", "90", "91", "92", "93"].includes(two)) return "MIXX";
  if (["78", "79", "96", "97", "98", "99"].includes(two)) return "FLOOZ";
  return null;
}
