"use client";

import { useCallback, useEffect, useState } from "react";
import { fcfa } from "@/lib/api";
import { useI18n, useT } from "@/lib/i18n/client";
import { ENTRY_LABEL, type ProWallet } from "@/lib/wallet";

// Solde d'un restaurant, d'un marchand ou d'un livreur, et bouton « Retirer » (backend/PORTEFEUILLE.md §8, §10).
// La part d'une commande est bloquée jusqu'à la livraison ; seule la partie disponible se retire, vers le numéro de
// reversement enregistré, avec le code PIN (ou le mot de passe du gérant) à chaque retrait.
type Fetcher = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

const STATUS: Record<string, string> = { PENDING: "En cours", SENT: "Envoyé", FAILED: "Non parti, recrédité", UNKNOWN: "En vérification" };

export default function ProWalletPanel({ fetcher, secretLabel = "Votre code PIN", passwordAllowed = false }: { fetcher: Fetcher; secretLabel?: string; passwordAllowed?: boolean }) {
  const t = useT();
  const { locale } = useI18n();
  const [w, setW] = useState<ProWallet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(() => {
    fetcher<ProWallet>("/wallet")
      .then(setW)
      .catch((e) => setError((e as Error).message));
  }, [fetcher]);
  useEffect(load, [load]);

  async function withdraw(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const p = await fetcher<{ amount: number; phone: string; status: string }>("/wallet/payouts", { method: "POST", body: { amount: Number(form.get("amount")), secret: String(form.get("secret") ?? "") } });
      setDone(p.status === "SENT" ? t("{amount} envoyés au {phone}.", { amount: fcfa(p.amount), phone: p.phone }) : t("Retrait de {amount} en cours vers le {phone}.", { amount: fcfa(p.amount), phone: p.phone }));
      setOpen(false);
      load();
    } catch (err) {
      setError((err as Error).message);
      load();
    } finally {
      setBusy(false);
    }
  }

  if (!w) return error ? <p className="text-sm text-red-700">{error}</p> : null;
  if (!w.enabled) return <p className="rounded-xl bg-stone-50 p-4 text-sm text-stone-600">{t("Le solde Zedeka n'est pas encore ouvert. Vos paiements continuent comme avant.")}</p>;
  const day = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const box = "rounded-xl border border-stone-200 bg-white p-4";

  return (
    <div className="space-y-4">
      <section className="rounded-xl bg-emerald-700 p-4 text-white">
        <p className="text-[13px] text-white/80">{t("Disponible à retirer")}</p>
        <p className="text-[32px] font-bold">{fcfa(w.available)}</p>
        {w.held > 0 && <p className="text-[13px] text-white/80">{t("{amount} bloqués jusqu'à la livraison des commandes", { amount: fcfa(w.held) })}</p>}
        {w.frozen && <p className="mt-2 rounded-lg bg-white/15 px-3 py-1 text-xs font-semibold">{t("Ce solde est bloqué. Contactez Zedeka au +228 78 27 87 44.")}</p>}
      </section>

      {!w.frozen && (
        <section className={box}>
          {!w.payoutPhone ? (
            <p className="text-sm text-stone-600">{t("Aucun numéro mobile money enregistré pour les retraits. Demandez à Zedeka de l'ajouter.")}</p>
          ) : !open ? (
            <button type="button" onClick={() => setOpen(true)} disabled={w.available < w.payoutMin} className="w-full rounded-lg bg-emerald-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
              {t("Retirer mon argent")}
            </button>
          ) : (
            <form onSubmit={withdraw} className="space-y-2">
              <p className="text-sm text-stone-600">{t("Vers le {phone}", { phone: w.payoutPhone })}</p>
              <input name="amount" inputMode="numeric" defaultValue={w.available} className="w-full rounded-lg border border-stone-300 px-3 py-2" placeholder={t("Montant")} required />
              <input
                name="secret"
                type="password"
                inputMode={passwordAllowed ? "text" : "numeric"}
                autoComplete="off"
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
                placeholder={t(secretLabel)}
                required
              />
              <button disabled={busy} className="w-full rounded-lg bg-emerald-600 px-4 py-3 font-semibold text-white disabled:opacity-60">
                {busy ? t("Envoi…") : t("Confirmer le retrait")}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="w-full text-sm text-stone-500">
                {t("Annuler")}
              </button>
            </form>
          )}
          <p className="mt-2 text-xs text-stone-500">{t("Retrait minimum {min}, {n} par jour au plus. Après un changement de numéro, les retraits attendent 24 h.", { min: fcfa(w.payoutMin), n: w.payoutsPerDay })}</p>
          {done && <p className="mt-1 text-sm text-emerald-700">{done}</p>}
          {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
        </section>
      )}

      {w.payouts.length > 0 && (
        <section className={box}>
          <p className="mb-2 font-semibold">{t("Retraits")}</p>
          <ul className="divide-y divide-stone-100 text-sm">
            {w.payouts.map((p) => (
              <li key={p.id} className="flex justify-between py-2">
                <span>
                  {fcfa(p.amount)} · {p.phone}
                  <span className="block text-xs text-stone-500">{day(p.createdAt)}</span>
                </span>
                <span className="text-stone-600">{t(STATUS[p.status] ?? p.status)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={box}>
        <p className="mb-2 font-semibold">{t("Mouvements")}</p>
        {w.entries.length === 0 ? (
          <p className="text-sm text-stone-500">{t("Aucun mouvement pour l'instant.")}</p>
        ) : (
          <ul className="divide-y divide-stone-100 text-sm">
            {w.entries.map((e) => (
              <li key={e.id} className="flex justify-between py-2">
                <span>
                  {t(ENTRY_LABEL[e.kind] ?? e.kind)}
                  {e.note && <span className="block text-xs text-stone-500">{e.note}</span>}
                  <span className="block text-xs text-stone-500">{day(e.createdAt)}</span>
                </span>
                <span className={e.amount < 0 ? "text-stone-700" : "text-emerald-700"}>{e.amount === 0 ? "—" : `${e.amount > 0 ? "+" : ""}${fcfa(e.amount)}`}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// Lien vers le solde, montré seulement une fois le solde ouvert par la direction.
export function ProWalletLink({ fetcher, href }: { fetcher: Fetcher; href: string }) {
  const t = useT();
  const [w, setW] = useState<ProWallet | null>(null);
  useEffect(() => {
    fetcher<ProWallet>("/wallet").then(setW).catch(() => {});
  }, [fetcher]);
  if (!w?.enabled) return null;
  return (
    <a href={href} className="flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200">
      <span>{t("Mon solde Zedeka : {amount} disponibles", { amount: fcfa(w.available) })}</span>
      <span aria-hidden="true">→</span>
    </a>
  );
}
