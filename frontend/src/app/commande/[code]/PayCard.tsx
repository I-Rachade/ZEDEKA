"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { input, primary } from "@/app/app/ui";
import { fcfa, payOrder, placedHere, readPayment, type MobileNetwork, type OrderPayment } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import PinField from "@/components/PinField";
import { payWithWallet, useCustomerWallet } from "@/lib/wallet";

// Même délai que le serveur (backend/src/payments/service.ts RETRY_AFTER_MS) : pas de nouvelle demande pendant 60 s.
const RETRY_AFTER_MS = 60_000;

const NETWORKS: { id: MobileNetwork; label: string }[] = [
  { id: "MIXX", label: "Mixx by Yas" },
  { id: "FLOOZ", label: "Flooz" },
];

// Paiement mobile money depuis le suivi : le client saisit son numéro, reçoit la demande sur son téléphone et la
// valide avec son code secret. La carte vérifie l'état toutes les 5 s tant que la demande est en attente.
// Sans paiement confirmé au bout de 15 min, la commande passe en espèces à la livraison (le serveur s'en charge).
export default function PayCard({ code }: { code: string }) {
  const t = useT();
  const router = useRouter();
  const [state, setState] = useState<OrderPayment | null>(null);
  const [phone, setPhone] = useState("");
  const [network, setNetwork] = useState<MobileNetwork>("MIXX");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const wallet = useCustomerWallet();

  const load = useCallback(async () => {
    const p = await readPayment(code);
    setState((before) => {
      if (before && !before.paid && p?.paid) router.refresh();
      return p;
    });
    return p;
  }, [code, router]);

  useEffect(() => {
    if (!placedHere(code)) return;
    void load().then((p) => {
      if (!p) return;
      setPhone((v) => v || p.last?.phone || p.suggestedPhone);
      setNetwork(p.last?.network ?? p.suggestedNetwork ?? "MIXX");
    });
  }, [code, load]);

  const waiting = state?.last?.status === "PENDING";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [waiting, load]);
  // Demande en attente : « Renvoyer » grisé pendant 60 s (revue du 24 décembre 2026), le temps que le client la
  // valide ; un second appui ferait une seconde demande sur son téléphone. Compte à rebours chaque seconde.
  const [now, setNow] = useState(() => Date.now());
  const sentAt = waiting && state?.last ? new Date(state.last.at).getTime() : 0;
  // Borné à 60 s : l'horloge du téléphone peut différer de celle du serveur.
  const retryIn = waiting ? Math.min(RETRY_AFTER_MS / 1000, Math.max(0, Math.ceil((sentAt + RETRY_AFTER_MS - now) / 1000))) : 0;
  useEffect(() => {
    if (!retryIn) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [retryIn]);

  if (!state || !state.enabled || state.paymentMethod !== "MOBILE_MONEY") return null;

  if (state.paid)
    return (
      <section className="card-gloss rounded-[12px] bg-surface px-5 py-4">
        <p className="font-semibold text-emerald-700">{t("Payé par mobile money")}</p>
        <p className="text-sm text-stone-500">{t("Rien à payer à la livraison.")}</p>
      </section>
    );

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await payOrder(code, phone, network);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card-gloss rounded-[12px] bg-surface px-5 py-4">
      <p className="font-semibold">{t("Payer {amount} par mobile money", { amount: fcfa(state.total) })}</p>
      {state.test && <p className="text-xs font-semibold text-amber-700">{t("Mode test : aucun argent réel n'est prélevé.")}</p>}
      {waiting ? (
        <p className="mt-1 text-sm text-stone-600">{t("Demande envoyée au {phone}. Validez-la sur votre téléphone avec votre code secret.", { phone: state.last!.phone })}</p>
      ) : (
        state.last &&
        state.last.status !== "APPROVED" && <p className="mt-1 text-sm text-red-700">{t("Paiement non abouti. Réessayez, ou payez en espèces à la livraison.")}</p>
      )}
      <form onSubmit={pay} className="mt-3 space-y-2">
        <div className="flex gap-2">
          {NETWORKS.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => setNetwork(n.id)}
              className={`flex-1 rounded-[10px] border px-3 py-2 text-sm font-semibold ${network === n.id ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-stone-200 text-stone-600"}`}
            >
              {n.label}
            </button>
          ))}
        </div>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder={t("Numéro mobile money")} className={input} required />
        <button disabled={busy || retryIn > 0} className={`${primary} w-full disabled:opacity-60`}>
          {busy ? t("Envoi…") : retryIn > 0 ? t("Renvoyer la demande dans {seconds} s", { seconds: retryIn }) : waiting ? t("Renvoyer la demande") : t("Payer maintenant")}
        </button>
      </form>
      <p className="mt-2 text-xs text-stone-500">{t("Sans paiement dans les 15 minutes, vous payez en espèces à la livraison.")}</p>
      {wallet?.enabled && !wallet.frozen && !waiting && <WalletPay code={code} total={state.total} available={wallet.available} onPaid={load} />}
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
    </section>
  );
}

// Payer avec le solde Zedeka : code PIN du compte à chaque paiement, tout le total ou rien (backend/PORTEFEUILLE.md §7).
function WalletPay({ code, total, available, onPaid }: { code: string; total: number; available: number; onPaid: () => Promise<unknown> }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const enough = available >= total;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const pin = String(new FormData(e.currentTarget).get("pin") ?? "");
    setBusy(true);
    setError("");
    try {
      await payWithWallet(code, pin);
      await onPaid();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 border-t border-stone-100 pt-3">
      <p className="text-sm font-semibold">{t("Ou avec votre solde Zedeka : {amount} disponibles", { amount: fcfa(available) })}</p>
      {!enough ? (
        <p className="text-xs text-stone-500">{t("Solde insuffisant pour cette commande. Rechargez dans Profil, Mon solde.")}</p>
      ) : !open ? (
        <button type="button" onClick={() => setOpen(true)} className="mt-2 w-full rounded-[10px] border border-emerald-600 px-3 py-2 text-sm font-semibold text-emerald-800">
          {t("Payer {amount} avec mon solde", { amount: fcfa(total) })}
        </button>
      ) : (
        <form onSubmit={submit} className="mt-2 space-y-2">
          <PinField name="pin" label={t("Votre code PIN")} autoFocus />
          <button disabled={busy} className={`${primary} w-full`}>
            {busy ? t("Envoi…") : t("Confirmer le paiement")}
          </button>
        </form>
      )}
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  );
}
