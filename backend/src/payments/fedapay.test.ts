import { describe, expect, it } from "vitest";
import { collectStatusOf, fedapayProvider, signFedapay, transferStatusOf, verifyFedapaySignature } from "./fedapay.js";
import { guessNetwork, togoPhone } from "./provider.js";

const NOW = 1_765_300_000_000;

function fakeFetch(responses: Record<string, unknown>) {
  const calls: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/v1/, "");
    calls.push({ method: init.method ?? "GET", url, body: init.body ? JSON.parse(String(init.body)) : null, auth: new Headers(init.headers).get("authorization") });
    const key = `${init.method} ${path}`;
    const data = responses[key];
    if (data === undefined) return new Response(JSON.stringify({ message: `inattendu ${key}` }), { status: 404 });
    return new Response(JSON.stringify(data), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe("FedaPay", () => {
  it("signature : acceptée si juste et récente, refusée sinon", () => {
    const body = '{"name":"transaction.approved","entity":{"id":7}}';
    const t = Math.floor(NOW / 1000);
    const header = signFedapay(body, "wh_secret", t);
    expect(verifyFedapaySignature(body, header, "wh_secret", t + 10)).toBe(true);
    expect(verifyFedapaySignature(body + " ", header, "wh_secret", t)).toBe(false);
    expect(verifyFedapaySignature(body, header, "autre", t)).toBe(false);
    expect(verifyFedapaySignature(body, header, "wh_secret", t + 3600)).toBe(false);
    expect(verifyFedapaySignature(body, undefined, "wh_secret", t)).toBe(false);
  });

  it("encaissement : transaction, jeton, puis demande sur le téléphone par le réseau Mixx (sandbox)", async () => {
    const { fetcher, calls } = fakeFetch({
      "POST /transactions": { "v1/transaction": { id: 42, status: "pending" } },
      "POST /transactions/42/token": { token: "tok_1", url: "https://x" },
      "POST /togocel": { message: "ok" },
    });
    const p = fedapayProvider({ secretKey: "sk_sandbox_x", webhookSecret: "wh", live: false, fetcher });
    const r = await p.collect({ reference: "pay1", amount: 3500, phone: "+22890112233", network: "MIXX", description: "Zedeka ZD-1", customerName: "Ama Mensah" });
    expect(r).toEqual({ providerRef: "42", status: "PENDING" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://sandbox-api.fedapay.com/v1/transactions",
      "https://sandbox-api.fedapay.com/v1/transactions/42/token",
      "https://sandbox-api.fedapay.com/v1/togocel",
    ]);
    expect(calls[0].auth).toBe("Bearer sk_sandbox_x");
    expect(calls[0].body).toMatchObject({ amount: 3500, currency: { iso: "XOF" }, customer: { firstname: "Ama", lastname: "Mensah", phone_number: { number: "90112233", country: "TG" } } });
    expect(calls[2].body).toMatchObject({ token: "tok_1", phone_number: { number: "90112233", country: "TG" } });
  });

  it("versement : création puis envoi immédiat, en production", async () => {
    const { fetcher, calls } = fakeFetch({ "POST /payouts": { "v1/payout": { id: 9, status: "pending" } }, "PUT /payouts/start": { payouts: [{ id: 9 }] } });
    const p = fedapayProvider({ secretKey: "sk_live_x", webhookSecret: "wh", live: true, fetcher });
    expect(await p.transfer({ reference: "t1", amount: 10000, phone: "+22898112233", network: "FLOOZ", name: "Chez Ama", description: "Relevé" })).toEqual({ providerRef: "9", status: "PENDING" });
    expect(calls[0].url).toBe("https://api.fedapay.com/v1/payouts");
    expect(calls[0].body).toMatchObject({ mode: "moov_tg", amount: 10000 });
    expect(calls[1].body).toEqual({ payouts: [{ id: 9 }] });
  });

  it("refus du fournisseur : erreur avec son message", async () => {
    const fetcher = (async () => new Response(JSON.stringify({ message: "Solde insuffisant" }), { status: 422 })) as unknown as typeof fetch;
    const p = fedapayProvider({ secretKey: "k", webhookSecret: "wh", live: false, fetcher });
    await expect(p.transfer({ reference: "t", amount: 500, phone: "+22890112233", network: "MIXX", name: "X", description: "d" })).rejects.toThrow("Solde insuffisant");
  });

  it("notifications : signature vérifiée, type et numéro lus", async () => {
    const p = fedapayProvider({ secretKey: "k", webhookSecret: "wh", live: false, now: () => NOW });
    const body = JSON.stringify({ name: "payout.sent", entity: { id: 9, status: "sent" } });
    const header = signFedapay(body, "wh", Math.floor(NOW / 1000));
    expect(await p.parseWebhook(body, { "x-fedapay-signature": header })).toEqual({ kind: "TRANSFER", providerRef: "9", status: "SENT" });
    await expect(p.parseWebhook(body, { "x-fedapay-signature": "t=1,s=00" })).rejects.toThrow();
  });

  it("états", () => {
    expect(collectStatusOf("approved")).toBe("APPROVED");
    expect(collectStatusOf("canceled")).toBe("DECLINED");
    expect(collectStatusOf("pending")).toBe("PENDING");
    expect(transferStatusOf("sent")).toBe("SENT");
    expect(transferStatusOf("failed")).toBe("FAILED");
    expect(transferStatusOf("processing")).toBe("PENDING");
  });
});

describe("numéros", () => {
  it("format togolais et réseau deviné", () => {
    expect(togoPhone("90 11 22 33")).toBe("+22890112233");
    expect(togoPhone("+228 90112233")).toBe("+22890112233");
    expect(togoPhone("0022890112233")).toBe("+22890112233");
    expect(togoPhone("1234")).toBeNull();
    expect(guessNetwork("+22890112233")).toBe("MIXX");
    expect(guessNetwork("+22870112233")).toBe("MIXX");
    expect(guessNetwork("+22899112233")).toBe("FLOOZ");
  });
});
