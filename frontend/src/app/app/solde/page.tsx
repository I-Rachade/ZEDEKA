"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { fcfa, type MobileNetwork } from "@/lib/api";
import { useSession } from "@/lib/customer";
import { useHydrated } from "@/lib/device";
import { useI18n, useT } from "@/lib/i18n/client";
import { ENTRY_LABEL, readTopup, readWallet, startTopup, type CustomerWallet } from "@/lib/wallet";
import { card, input, primary, TopBar } from "../ui";
import ComingSoon from "../ComingSoon";

// « Mon solde Zedeka » : recharger par mobile money, voir les mouvements. Le solde sert uniquement à payer sur
// Zedeka : pas de retrait, pas d'envoi à quelqu'un (backend/PORTEFEUILLE.md).
export default function WalletPage() {
  const t = useT();
  const { locale } = useI18n();
  const hydrated = useHydrated();
  const session = useSession();
  const [w, setW] = useState<CustomerWallet | null>(null);
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState("");
  const [network, setNetwork] = useState<MobileNetwork>("MIXX");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const prefilled = useRef(false);

  const load = useCallback(async () => {
    const fresh = await readWallet().catch((e) => {
      setError((e as Error).message);
      return null;
    });
    if (!fresh) return null;
    setW(fresh);
    // Numéro et réseau du compte proposés une fois, sans écraser ce que le client a tapé.
    if (!prefilled.current) {
      prefilled.current = true;
      setPhone(fresh.pendingTopup?.phone ?? fresh.suggestedPhone);
      setNetwork(fresh.pendingTopup?.network ?? fresh.suggestedNetwork ?? "MIXX");
    }
    return fresh;
  }, []);
  useEffect(() => {
    if (session) void load();
  }, [session, load]);

  // Recharge en attente : relue toutes les 5 s jusqu'à la validation sur le téléphone (15 min au plus).
  const pending = w?.pendingTopup;
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(async () => {
      const r = await readTopup(pending.id).catch(() => null);
      if (r && r.status !== "PENDING") {
        setNote(r.status === "APPROVED" ? t("Recharge de {amount} reçue.", { amount: fcfa(r.amount) }) : t("Recharge non aboutie. Rien n'a été prélevé."));
        void load();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [pending, load, t]);

  async function topup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await startTopup(Number(amount), phone, network);
      setAmount("");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const day = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  // Solde pas encore ouvert : la page Services avec « Me prévenir » (écran validé le 25/12).
  if (w && !w.enabled) return <ComingSoon items={[{ tool: "WALLET", title: "Solde Zedeka", icon: "wallet" }]} back="/app/profil" />;

  return (
    <div>
      <TopBar title="Mon solde Zedeka" back="/app/profil" />
      <div className="space-y-4 px-4 py-4">
        {!hydrated ? null : !session ? (
          <section className={`${card} space-y-3 p-4`}>
            <p className="text-sm text-stone-600">{t("Connectez-vous pour voir votre solde.")}</p>
            <Link href="/app/connexion?suite=/app/solde" className={primary}>
              {t("Se connecter")}
            </Link>
          </section>
        ) : !w ? (
          error && <p className="text-sm text-red-700">{error}</p>
        ) : !w.enabled ? (
          <section className={`${card} p-4 text-sm text-stone-600`}>{t("Le solde Zedeka n'est pas encore disponible.")}</section>
        ) : (
          <>
            <section className="deep-green rounded-[12px] p-4 text-white">
              <p className="text-[13px] text-white/80">{t("Solde disponible")}</p>
              <p className="font-display text-[34px] font-extrabold">{fcfa(w.available).replace(/\u202f/g, "\u00a0")}</p>
              <p className="text-[13px] text-white/80">{t("Pour payer vos commandes sur Zedeka, avec votre code PIN.")}</p>
              {w.test && <p className="mt-2 rounded-lg bg-white/15 px-3 py-1 text-xs font-semibold">{t("Mode test : aucun argent réel n'est prélevé.")}</p>}
              {w.frozen && <p className="mt-2 rounded-lg bg-white/15 px-3 py-1 text-xs font-semibold">{t("Ce solde est bloqué. Contactez Zedeka au +228 78 27 87 44.")}</p>}
            </section>

            {!w.frozen && (
              <section className={`${card} space-y-3 p-4`}>
                <p className="font-semibold">{t("Recharger mon solde")}</p>
                {pending ? (
                  <p className="text-sm text-stone-600">{t("Demande de {amount} envoyée au {phone}. Validez-la sur votre téléphone avec votre code secret.", { amount: fcfa(pending.amount), phone: pending.phone })}</p>
                ) : (
                  <form onSubmit={topup} className="space-y-2">
                    <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder={t("Montant (de {min} à {max})", { min: fcfa(w.limits.topupMin), max: fcfa(w.limits.topupMax) })} className={input} required />
                    <div className="flex gap-2">
                      {w.networks.map((n) => (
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
                      {busy ? t("Envoi…") : t("Recharger mon solde")}
                    </button>
                  </form>
                )}
                <p className="text-xs text-stone-500">{t("Solde maximum : {max}. Le solde ne se retire pas et ne s'envoie pas à une autre personne.", { max: fcfa(w.limits.maxBalance) })}</p>
                {note && <p className="text-sm text-emerald-700">{note}</p>}
                {error && <p className="text-sm text-red-700">{error}</p>}
              </section>
            )}

            <section className={`${card} p-4`}>
              <p className="mb-2 font-semibold">{t("Mouvements")}</p>
              {w.entries.length === 0 ? (
                <p className="text-sm text-stone-500">{t("Aucun mouvement pour l'instant.")}</p>
              ) : (
                <ul className="divide-y divide-stone-100">
                  {w.entries.map((e) => (
                    <li key={e.id} className="flex items-center justify-between py-2 text-sm">
                      <span>
                        <span className="block font-medium">{t(ENTRY_LABEL[e.kind] ?? e.kind)}</span>
                        <span className="text-xs text-stone-500">{day(e.createdAt)}</span>
                      </span>
                      <span className={`font-semibold ${e.amount < 0 ? "text-stone-700" : "text-emerald-700"}`}>
                        {e.amount > 0 ? "+" : ""}
                        {fcfa(e.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
