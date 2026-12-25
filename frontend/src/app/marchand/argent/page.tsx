"use client";

import { useEffect, useState } from "react";
import { card, Skeleton, TopBar } from "@/app/app/ui";
import { fcfa } from "@/lib/api";
import { useI18n, useT } from "@/lib/i18n/client";
import { merchantFetch, type Dashboard, type MerchantParcel, type Payout } from "@/lib/merchant";
import { useMerchant } from "../MerchantShell";
import { ParcelRow, shortDate } from "../ui";
import Link from "next/link";
import { Icon } from "@/components/panel/icons";
import { ProWalletLink } from "@/components/wallet/ProWalletPanel";

// Argent de la boutique : solde à recevoir (contre-remboursements moins la livraison), colis concernés, reversements.
export default function MoneyPage() {
  const t = useT();
  const { locale } = useI18n();
  const { me } = useMerchant();
  const [data, setData] = useState<Dashboard | null>(null);
  const [unpaid, setUnpaid] = useState<MerchantParcel[] | null>(null);
  const [payouts, setPayouts] = useState<Payout[] | null>(null);

  useEffect(() => {
    merchantFetch<Dashboard>("/dashboard").then(setData).catch(() => {});
    merchantFetch<MerchantParcel[]>("/parcels?filter=done")
      .then((list) => setUnpaid(list.filter((p) => p.status === "DELIVERED" && !p.paidOut)))
      .catch(() => setUnpaid([]));
    merchantFetch<Payout[]>("/payouts").then(setPayouts).catch(() => setPayouts([]));
  }, []);

  const m = me?.merchant;
  return (
    <div>
      <TopBar title="Mon argent" />
      <div className="space-y-5 px-4 pb-6 pt-4">
        <ProWalletLink fetcher={merchantFetch} href="/marchand/solde" />
        {/* Montant en grand dans une carte blanche, rappel mobile money en alerte jaune, 3 étapes, une seule liste
            (écran validé le 25/12). */}
        <section className={`${card} p-5`}>
          <p className="text-[13px] text-stone-500">{data && data.balance < 0 ? t("Frais de livraison à régler") : t("À recevoir de Zedeka")}</p>
          <p className="mt-1 text-[34px] font-bold tracking-tight">{data ? fcfa(Math.abs(data.balance)) : "…"}</p>
          {m?.payoutPhone ? (
            <p className="text-[13px] text-stone-500">{t("Reversé par mobile money au {phone}", { phone: m.payoutPhone })}</p>
          ) : (
            m && (
              <Link href="/marchand/boutique" className="mt-3 flex items-center gap-3 rounded-xl bg-amber-50 p-3 text-[13px] text-amber-950">
                <Icon name="wallet" className="h-5 w-5 shrink-0 text-amber-700" />
                <span className="flex-1">{t("Ajoutez votre numéro mobile money pour être payé plus vite.")}</span>
                <span className="font-semibold text-amber-800">{t("Ajouter")}</span>
              </Link>
            )
          )}
          {unpaid && unpaid.length === 0 && <p className="mt-2 text-[13px] text-stone-500">{t("Rien en attente.")}</p>}
        </section>

        {data && (
          <div className="grid grid-cols-2 gap-3">
            <div className={`${card} p-4`}>
              <p className="text-[12px] text-stone-500">{t("Encaissé ce mois")}</p>
              <p className="mt-1 text-[20px] font-bold">{fcfa(data.month.cod)}</p>
            </div>
            <div className={`${card} p-4`}>
              <p className="text-[12px] text-stone-500">{t("Colis ce mois")}</p>
              <p className="mt-1 text-[20px] font-bold">
                {data.month.delivered} / {data.month.sent}
              </p>
              <p className="text-[12px] text-stone-500">{t("livrés / envoyés")}</p>
            </div>
          </div>
        )}

        <section>
          <h2 className="px-1 pb-2 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Comment ça marche")}</h2>
          <ol className={`${card} divide-y divide-stone-100`}>
            {[t("Le livreur encaisse le prix chez le client"), t("Zedeka vous reverse, moins la livraison si votre boutique la paie"), t("Payé en ligne : seule la livraison est retenue")].map((label, i) => (
              <li key={label} className="flex items-center gap-3 p-3.5 text-[14px]">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 font-semibold text-emerald-700">{i + 1}</span>
                {label}
              </li>
            ))}
          </ol>
        </section>

        {unpaid && unpaid.length > 0 && (
          <section className="space-y-3">
            <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Pas encore reversés")}</h2>
            {unpaid.map((p) => (
              <ParcelRow key={p.id} p={p} />
            ))}
          </section>
        )}

        <section className="space-y-3">
          <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Reversements")}</h2>
          {!payouts ? (
            <Skeleton rows={2} />
          ) : payouts.length === 0 ? (
            <p className={`${card} p-4 text-center text-[13px] text-stone-500`}>{t("Aucun reversement pour l'instant.")}</p>
          ) : (
            <ul className={`${card} divide-y divide-stone-100 px-4`}>
              {payouts.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-3">
                  <span>
                    <span className="block font-medium">{shortDate(p.createdAt, locale)}</span>
                    <span className="block text-[13px] text-stone-500">{t("{n} colis", { n: p.orderCount })}</span>
                  </span>
                  <span className={`font-bold ${p.amount < 0 ? "text-red-700" : "text-emerald-700"}`}>{fcfa(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
