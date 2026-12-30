"use client";

import DataTable from "@/components/panel/DataTable";
import { button, Card, ErrorNote, input, Loading, PageHeader, StatTile } from "@/components/panel/ui";
import { useEffect, useState } from "react";
import { fcfa } from "@/lib/api";
import type { Settlement } from "@/lib/restaurant";
import { useRestaurant } from "../useRestaurant";
import { currentLang, dateLocale } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { ProWalletLink } from "@/components/wallet/ProWalletPanel";
import { restaurantFetch } from "@/lib/restaurant";

type Movement = { kind: "DEPOSIT" | "ORDER"; id: string; at: string; amount: number; note: string | null; code: string | null };
type Deposit = { active: boolean; deposited: number; consumed: number; balance: number; low: boolean; threshold: number; movements: Movement[] };
type Data = {
  settlements: Settlement[];
  pending: { orders: number; sales: number; commission: number; amountDue: number };
  subscriptionFee?: number | null;
  plan?: "FREE" | "ESSENTIEL" | "PRO";
  deposit?: Deposit;
};

const day = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(currentLang()), { timeZone: "UTC" });

export default function RestaurantSettlementsPage() {
  const { data, error } = useRestaurant<Data>("/settlements");
  const t = useT();
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  return (
    <div className="space-y-4">
      <PageHeader icon="wallet" title="Relevés" count={data.settlements.length} description="Ce que Zedeka vous doit pour les commandes livrées, et les versements déjà faits. Les retraits payés au comptoir n'y figurent pas : vous les avez encaissés." />
      <ProWalletLink fetcher={restaurantFetch} href="/restaurant/solde" />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Commandes à régler" value={data.pending.orders} hint="livrées, pas encore versées" />
        <StatTile label="Ventes" value={fcfa(data.pending.sales)} />
        {data.plan === "FREE" && data.pending.commission === 0 ? (
          <StatTile label="Formule Free" value={`${fcfa(0)}/${t("mois")}`} hint="5 % de commission, livraisons payées à la course" />
        ) : data.pending.commission > 0 || !data.subscriptionFee ? (
          <StatTile label="Commission Zedeka" value={fcfa(data.pending.commission)} />
        ) : (
          <StatTile label={data.plan === "PRO" ? "Abonnement Zedeka Pro" : "Abonnement Zedeka"} value={`${fcfa(data.subscriptionFee)}/${t("mois")}`} hint="aucune commission sur vos ventes" />
        )}
        {/* Négatif : surtout des retraits encaissés au comptoir, dont la commission revient à Zedeka. */}
        {data.pending.amountDue >= 0 ? (
          <StatTile label="À vous verser" value={fcfa(data.pending.amountDue)} />
        ) : (
          <StatTile label="À verser à Zedeka" value={fcfa(-data.pending.amountDue)} hint="commission des retraits payés au comptoir" />
        )}
      </div>

      {data.deposit?.active && <DepositCard deposit={data.deposit} />}

      <SalesExport />

      <Card title="Historique des relevés" icon="receipt">
        <DataTable
          rows={data.settlements}
          rowKey={(s) => s.id}
          empty="Aucun relevé pour le moment. Zedeka établit les relevés depuis son espace finances."
          columns={[
            { header: "Période", mobile: "title", cell: (s) => t("{from} au {to}", { from: day(s.periodStart), to: day(s.periodEnd) }) },
            {
              header: "Statut",
              mobile: "badge",
              cell: (s) =>
                s.paidAt ? (
                  <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs text-emerald-800">
                    {t("Versé le {date}", { date: day(s.paidAt) })}
                    {s.payoutMethod === "MOBILE_MONEY" ? ` · ${t("mobile money")}${s.payoutRef ? ` (${s.payoutRef})` : ""}` : s.payoutMethod === "CASH" ? ` · ${t("espèces")}` : ""}
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-800">{t("À verser")}</span>
                ),
            },
            { header: "Commandes", cell: (s) => s.orderCount },
            { header: "Ventes", align: "right", cell: (s) => fcfa(s.orderTotal) },
            { header: "Commission", align: "right", cell: (s) => fcfa(s.commission) },
            { header: "Montant", align: "right", cell: (s) => <span className="font-semibold">{fcfa(s.amountDue)}</span> },
          ]}
        />
      </Card>
    </div>
  );
}

// Dépôt Zedeka : l'argent laissé par Zedeka, sur lequel le restaurant se paie les plats des commandes livrées.
function DepositCard({ deposit }: { deposit: Deposit }) {
  const t = useT();
  return (
    <Card title="Dépôt Zedeka" icon="wallet">
      <p className={`text-2xl font-bold ${deposit.low ? "text-red-700" : ""}`}>{fcfa(deposit.balance)}</p>
      <p className="mb-3 text-sm text-stone-600">
        {deposit.low
          ? t("Solde bas : Zedeka va recharger votre dépôt.")
          : t("Pour chaque commande livrée par un livreur salarié Zedeka, prenez le prix des plats sur cette somme. Un livreur indépendant vous paie les plats sur place. Zedeka recharge le dépôt.")}
      </p>
      <ul className="divide-y divide-stone-100 text-sm">
        {deposit.movements.map((m) => (
          <li key={`${m.kind}-${m.id}`} className="flex justify-between gap-2 py-2">
            <span>
              {day(m.at)} · {m.kind === "ORDER" ? t("Commande {code}", { code: m.code ?? "" }) : (m.note ?? (m.amount >= 0 ? t("Dépôt Zedeka") : t("Correction")))}
            </span>
            <span className={m.amount < 0 ? "" : "font-semibold text-emerald-700"}>
              {m.amount > 0 ? "+" : ""}
              {fcfa(m.amount)}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// Ventes du mois pour le comptable (plan 2027, module B étape 1) : une ligne par commande, fichier CSV (séparateur « ; »,
// lu tel quel par Excel en français). Heures en heure de Lomé (UTC).
type ExportRow = {
  code: string;
  createdAt: string;
  status: string;
  fulfillment: string;
  tableNumber: number | null;
  customerName: string;
  subtotal: number;
  discount: number;
  commission: number;
  paymentMethod: string;
  paymentStatus: string;
};
const csvCell = (v: string | number) => {
  const text = String(v);
  return /[;"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
function salesCsv(rows: ExportRow[]): string {
  const head = ["Date", "Heure", "Code", "Type", "Client", "Sous-total (FCFA)", "Remise (FCFA)", "Commission Zedeka (FCFA)", "Paiement", "Payée", "Statut"];
  const type = (r: ExportRow) => (r.tableNumber != null ? `Table ${r.tableNumber}` : r.fulfillment === "PICKUP" ? "A emporter / sur place" : "Livraison");
  const lines = rows.map((r) =>
    [
      `${r.createdAt.slice(8, 10)}/${r.createdAt.slice(5, 7)}/${r.createdAt.slice(0, 4)}`,
      r.createdAt.slice(11, 16),
      r.code,
      type(r),
      r.customerName,
      r.subtotal,
      r.discount,
      r.commission,
      r.paymentMethod === "MOBILE_MONEY" ? "Mobile money" : "Especes",
      r.paymentStatus === "PAID" ? "Oui" : "Non",
      r.status === "CANCELLED" ? "Annulee" : r.status === "DELIVERED" ? "Terminee" : "En cours",
    ]
      .map(csvCell)
      .join(";"),
  );
  return [head.join(";"), ...lines].join("\r\n");
}

function SalesExport() {
  const t = useT();
  const [month, setMonth] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setMonth(new Date().toISOString().slice(0, 7)), []);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const { rows } = await restaurantFetch<{ month: string; rows: ExportRow[] }>(`/sales-export?month=${month}`);
      const blob = new Blob(["\ufeff" + salesCsv(rows)], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ventes-${month}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Ventes du mois pour votre comptable" icon="doc">
      <p className="text-sm text-stone-600">{t("Une ligne par commande : date, code, client, montants, paiement. À ouvrir dans Excel ou à envoyer à votre comptable.")}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">{t("Mois")}</span>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={input} />
        </label>
        <button onClick={download} disabled={!month || busy} className={button}>
          {t("Télécharger (CSV)")}
        </button>
      </div>
      <ErrorNote message={error} />
    </Card>
  );
}
