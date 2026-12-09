"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { input, primary } from "@/app/app/ui";
import { fcfa, payOrder, placedHere, readPayment, type MobileNetwork, type OrderPayment } from "@/lib/api";
import { useT } from "@/lib/i18n/client";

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
        <button disabled={busy} className={`${primary} w-full`}>
          {busy ? t("Envoi…") : waiting ? t("Renvoyer la demande") : t("Payer maintenant")}
        </button>
      </form>
      <p className="mt-2 text-xs text-stone-500">{t("Sans paiement dans les 15 minutes, vous payez en espèces à la livraison.")}</p>
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
    </section>
  );
}
