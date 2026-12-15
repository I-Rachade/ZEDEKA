import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type CollectInput,
  type CollectStatus,
  type Network,
  type PaymentProvider,
  ProviderError,
  type ProviderEvent,
  type ProviderResult,
  type TransferInput,
  type TransferStatus,
} from "./provider.js";

// FedaPay (agrégateur, https://docs.fedapay.com) : encaissement mobile money par « transaction » (création, jeton,
// puis demande envoyée sur le téléphone du client) et versements par « payout ». Notifications signées dans
// l'en-tête X-FEDAPAY-SIGNATURE : « t=<horodatage>,s=<HMAC-SHA256 hex de "<t>.<corps brut>"> », comme la
// bibliothèque officielle fedapay-node (Webhook.constructEvent, tolérance 5 min).

export type FedapayConfig = {
  secretKey: string;
  webhookSecret: string;
  live: boolean;
  // Noms des réseaux chez FedaPay (à confirmer sur le compte : « togocel » pour Mixx by Yas, « moov_tg » pour Flooz).
  modes?: Partial<Record<Network, string>>;
  fetcher?: typeof fetch;
  now?: () => number;
};

const DEFAULT_MODES: Record<Network, string> = { MIXX: "togocel", FLOOZ: "moov_tg" };
const TOLERANCE_S = 300;
const CALL_TIMEOUT_MS = 25_000;

type Json = Record<string, unknown>;

// Les réponses enveloppent l'objet sous « v1/transaction », « v1/payout »… selon la version de l'API.
function unwrap(data: Json, name: string): Json {
  const inner = data[`v1/${name}`] ?? data[name];
  return (inner && typeof inner === "object" ? inner : data) as Json;
}

export function collectStatusOf(status: unknown): CollectStatus {
  const s = String(status ?? "").toLowerCase();
  if (s === "approved" || s === "transferred") return "APPROVED";
  if (["declined", "canceled", "cancelled", "refunded", "expired"].includes(s)) return "DECLINED";
  return "PENDING";
}

export function transferStatusOf(status: unknown): TransferStatus {
  const s = String(status ?? "").toLowerCase();
  if (s === "sent") return "SENT";
  if (s === "failed" || s === "declined" || s === "canceled" || s === "cancelled") return "FAILED";
  return "PENDING";
}

export function signFedapay(payload: string, secret: string, timestamp: number): string {
  return `t=${timestamp},s=${createHmac("sha256", secret).update(`${timestamp}.${payload}`, "utf8").digest("hex")}`;
}

export function verifyFedapaySignature(payload: string, header: string | undefined, secret: string, nowS: number): boolean {
  if (!header || !secret) return false;
  let t = -1;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=");
    if (k?.trim() === "t") t = Number.parseInt(v ?? "", 10);
    if (k?.trim() === "s" && v) sigs.push(v.trim());
  }
  if (!Number.isFinite(t) || t < 0 || !sigs.length) return false;
  if (Math.abs(nowS - t) > TOLERANCE_S) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`, "utf8").digest("hex"));
  return sigs.some((s) => {
    const got = Buffer.from(s);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

function splitName(name: string): { firstname: string; lastname: string } {
  const parts = name.trim().split(/\s+/);
  return { firstname: parts[0] || "Client", lastname: parts.slice(1).join(" ") || parts[0] || "Zedeka" };
}

// FedaPay attend le numéro sans l'indicatif, avec le pays à part.
const phoneNumber = (phone: string) => ({ number: phone.replace(/^\+228/, ""), country: "TG" });

export function fedapayProvider(config: FedapayConfig): PaymentProvider {
  const base = config.live ? "https://api.fedapay.com/v1" : "https://sandbox-api.fedapay.com/v1";
  const doFetch = config.fetcher ?? fetch;
  const now = config.now ?? Date.now;
  const modes = { ...DEFAULT_MODES, ...config.modes };

  async function call(method: string, path: string, body?: Json): Promise<Json> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${config.secretKey}`, "Content-Type": "application/json", Accept: "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch {
      // Coupure ou délai dépassé : la demande est peut-être arrivée chez FedaPay.
      throw new ProviderError("FedaPay injoignable", { definite: false });
    }
    const text = await res.text();
    let data: Json = {};
    try {
      data = text ? (JSON.parse(text) as Json) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      const message = typeof data.message === "string" ? data.message : `FedaPay ${res.status}`;
      // 4xx : refus net. 5xx : erreur de leur côté, on ne sait pas si la demande a été traitée.
      throw new ProviderError(message, { definite: res.status < 500 });
    }
    return data;
  }

  return {
    name: "fedapay",
    live: config.live,

    async collect(input: CollectInput): Promise<ProviderResult<CollectStatus>> {
      const created = unwrap(
        await call("POST", "/transactions", {
          description: input.description,
          amount: input.amount,
          currency: { iso: "XOF" },
          custom_metadata: { reference: input.reference },
          customer: { ...splitName(input.customerName), phone_number: phoneNumber(input.phone) },
        }),
        "transaction",
      );
      const id = String(created.id ?? "");
      if (!id) throw new ProviderError("FedaPay : transaction sans numéro");
      const token = await call("POST", `/transactions/${id}/token`);
      // Demande de paiement envoyée sur le téléphone du client (il valide avec son code secret).
      await call("POST", `/${modes[input.network]}`, { token: token.token, phone_number: phoneNumber(input.phone) });
      return { providerRef: id, status: "PENDING" };
    },

    async collectStatus(providerRef: string): Promise<CollectStatus> {
      return collectStatusOf(unwrap(await call("GET", `/transactions/${encodeURIComponent(providerRef)}`), "transaction").status);
    },

    async transfer(input: TransferInput): Promise<ProviderResult<TransferStatus>> {
      const created = unwrap(
        await call("POST", "/payouts", {
          amount: input.amount,
          currency: { iso: "XOF" },
          mode: modes[input.network],
          description: input.description,
          custom_metadata: { reference: input.reference },
          customer: { ...splitName(input.name), phone_number: phoneNumber(input.phone) },
        }),
        "payout",
      );
      const id = String(created.id ?? "");
      if (!id) throw new ProviderError("FedaPay : versement sans numéro");
      // Référence gardée avant l'envoi (audit du 15 décembre 2026) : si l'envoi ne répond pas, le versement reste
      // vérifiable et n'est pas refait à l'aveugle.
      await input.onCreated?.(id);
      try {
        await call("PUT", "/payouts/start", { payouts: [{ id: Number(id) || id }] });
      } catch (e) {
        const definite = e instanceof ProviderError && e.definite;
        throw new ProviderError(e instanceof Error ? e.message : "FedaPay injoignable", { definite, providerRef: id });
      }
      return { providerRef: id, status: "PENDING" };
    },

    async transferStatus(providerRef: string): Promise<ProviderResult<TransferStatus>> {
      const p = unwrap(await call("GET", `/payouts/${encodeURIComponent(providerRef)}`), "payout");
      const reason = typeof p.last_error_message === "string" ? p.last_error_message : undefined;
      return { providerRef, status: transferStatusOf(p.status), detail: reason };
    },

    async parseWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<ProviderEvent | null> {
      if (!verifyFedapaySignature(rawBody, headers["x-fedapay-signature"], config.webhookSecret, Math.floor(now() / 1000))) {
        throw new ProviderError("Signature invalide");
      }
      const event = JSON.parse(rawBody) as Json;
      const name = String(event.name ?? event.type ?? "");
      const entity = (event.entity ?? event.data ?? {}) as Json;
      const ref = String(entity.id ?? "");
      if (!ref) return null;
      if (name.startsWith("transaction.")) return { kind: "COLLECT", providerRef: ref, status: collectStatusOf(entity.status ?? name.split(".")[1]) };
      if (name.startsWith("payout.")) return { kind: "TRANSFER", providerRef: ref, status: transferStatusOf(entity.status ?? name.split(".")[1]) };
      return null;
    },
  };
}
