"use client";

import Link from "next/link";
import { useState } from "react";
import { adminFetch, roleOf, useStaff } from "@/lib/admin";
import { fcfa } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { useAction, useAdmin } from "../useAdmin";
import { buttonGhost, Card, Empty, ErrorNote, Loading, PageHeader, StatTile } from "../ui";

// Portefeuilles (backend/PORTEFEUILLE.md §12) : soldes des clients, restaurants, marchands et livreurs, retraits à
// trancher. Lecture : directeur, adjoint, comptable. Écritures : voir chaque bouton.
type Wallet = { id: string; ownerType: string; ownerId: string; ownerName: string; balance: number; held: number; available: number; frozenAt: string | null; frozenReason: string | null };
type Payout = { id: string; name: string; phone: string; amount: number; status: string; failure: string | null; createdAt: string };
type Data = { wallets: Wallet[]; totals: { ownerType: string; count: number; balance: number; held: number }[]; openPayouts: Payout[]; pendingTopups: number };

const OWNER_LABEL: Record<string, string> = { CUSTOMER: "Clients", RESTAURANT: "Restaurants", MERCHANT: "Marchands", DRIVER: "Livreurs" };

export default function WalletsPage() {
  const t = useT();
  const [type, setType] = useState("");
  const { data, error, reload } = useAdmin<Data>(`/wallets${type ? `?type=${type}` : ""}`);
  const director = roleOf(useStaff()) === "DIRECTOR";
  const action = useAction();

  async function resolve(p: Payout, sent: boolean) {
    const reason = window.prompt(sent ? t("Parti : référence vue sur le compte du fournisseur ?") : t("Pas parti : ce que vous avez vérifié ?"));
    if (!reason) return;
    await action.run(async () => {
      await adminFetch(`/wallet-payouts/${p.id}/resolve`, { method: "POST", body: { sent, reason } });
      await reload();
    });
  }

  if (!data) return error ? <ErrorNote message={error} /> : <Loading />;
  const total = (k: string) => data.totals.find((x) => x.ownerType === k);
  return (
    <div className="space-y-4">
      <PageHeader icon="wallet" title="Portefeuilles" description="Soldes Zedeka. Le total des soldes doit toujours correspondre à l'argent reçu sur le compte SEMOA, moins les retraits envoyés." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {["CUSTOMER", "RESTAURANT", "MERCHANT", "DRIVER"].map((k) => (
          <StatTile key={k} label={OWNER_LABEL[k]} value={fcfa(total(k)?.balance ?? 0)} hint={t("{n} soldes · {held} bloqués", { n: total(k)?.count ?? 0, held: fcfa(total(k)?.held ?? 0) })} />
        ))}
      </div>
      <ErrorNote message={action.error} />

      {data.openPayouts.length > 0 && (
        <Card title="Retraits en cours ou à vérifier" icon="send">
          <ul className="divide-y divide-stone-100 text-sm">
            {data.openPayouts.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{p.name}</span> · {fcfa(p.amount)} · {p.phone}
                  <span className="block text-xs text-stone-500">{p.status === "UNKNOWN" ? t("État inconnu : vérifiez sur le compte du fournisseur") : t("En attente du fournisseur")}{p.failure ? ` · ${p.failure}` : ""}</span>
                </span>
                {p.status === "UNKNOWN" && director && (
                  <span className="flex gap-2">
                    <button className={buttonGhost} onClick={() => resolve(p, true)}>
                      {t("Parti")}
                    </button>
                    <button className={buttonGhost} onClick={() => resolve(p, false)}>
                      {t("Pas parti : recréditer")}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Soldes" icon="wallet" action={
        <select value={type} onChange={(e) => setType(e.target.value)} className="rounded-lg border border-stone-300 px-2 py-1 text-sm">
          <option value="">{t("Tous")}</option>
          {Object.entries(OWNER_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {t(v)}
            </option>
          ))}
        </select>
      }>
        {data.wallets.length === 0 ? (
          <Empty>Aucun solde pour l&apos;instant.</Empty>
        ) : (
          <ul className="divide-y divide-stone-100 text-sm">
            {data.wallets.map((w) => (
              <li key={w.id}>
                <Link href={`/admin/portefeuilles/${w.id}`} className="flex items-center justify-between py-2 hover:bg-stone-50">
                  <span>
                    <span className="font-medium">{w.ownerName}</span>
                    <span className="block text-xs text-stone-500">
                      {t(OWNER_LABEL[w.ownerType] ?? w.ownerType)}
                      {w.frozenAt ? ` · ${t("gelé")} (${w.frozenReason ?? ""})` : ""}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="font-semibold">{fcfa(w.balance)}</span>
                    {w.held > 0 && <span className="block text-xs text-stone-500">{t("{amount} bloqués", { amount: fcfa(w.held) })}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
