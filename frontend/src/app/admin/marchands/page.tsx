"use client";

import FavoriteLinks from "../FavoriteLinks";
import { askConfirm } from "@/components/AlertDialog";
import { useState } from "react";
import DataTable from "@/components/panel/DataTable";
import { fcfa } from "@/lib/api";
import { adminFetch, formatTime, roleOf, telLink, useStaff, whatsappLink } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { input } from "@/components/panel/ui";
import { button, buttonGhost, Card, ErrorNote, Loading, PageHeader, StatTile, Tabs } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

type MerchantRow = {
  id: string;
  shopName: string;
  phone: string;
  owner: string | null;
  email: string | null;
  pickupAddress: string;
  pickupLatitude: number | null;
  pickupLongitude: number | null;
  pickupDays: number[];
  pickupTime: string | null;
  payoutPhone: string | null;
  active: boolean;
  liveEnabled: boolean;
  liveFeeMode: "COMMISSION" | "FIXED";
  liveCommissionRate: number;
  liveMonthlyFee: number | null;
  pickupRequestedAt: string | null;
  createdAt: string;
  sent30d: number;
  open: number;
  balance: number;
  balanceCount: number;
};
type Payout = { id: string; amount: number; orderCount: number; note: string | null; paidBy: string | null; createdAt: string; merchant: { id: string; shopName: string } };

const DAYS = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];

// Boutiques e-commerce de l'appli marchand : envois, ramassage habituel, contre-remboursements à reverser.
export default function MerchantsAdminPage() {
  const t = useT();
  const staff = useStaff();
  const director = roleOf(staff) === "DIRECTOR";
  const [tab, setTab] = useState<"boutiques" | "reversements">("boutiques");
  const { data, error, reload } = useAdmin<MerchantRow[]>("/merchants");
  const { error: actionError, run } = useAction();
  const [liveEdit, setLiveEdit] = useState<MerchantRow | null>(null);

  const toPay = data?.filter((m) => m.balanceCount > 0) ?? [];
  const recentPickups = data?.filter((m) => m.pickupRequestedAt && Date.now() - new Date(m.pickupRequestedAt).getTime() < 6 * 3600_000) ?? [];

  async function payout(m: MerchantRow) {
    const sign = m.balance >= 0 ? t("à verser à la boutique") : t("à réclamer à la boutique");
    if (!(await askConfirm(`${m.shopName} : ${fcfa(Math.abs(m.balance))} ${sign} (${m.balanceCount} ${t("colis")}). ${t("Enregistrer le reversement ?")}`, t("Enregistrer")))) return;
    if (await run(() => adminFetch("/finance/merchant-payouts", { method: "POST", body: { merchantId: m.id } }))) reload();
  }
  async function toggle(m: MerchantRow) {
    if (await run(() => adminFetch(`/merchants/${m.id}`, { method: "PATCH", body: { active: !m.active } }))) reload();
  }

  // Module « Vente en live » de la boutique et son tarif (commission sur les ventes du live ou forfait mensuel).
  async function saveLive(m: MerchantRow, f: FormData) {
    const body = {
      liveEnabled: f.get("liveEnabled") === "on",
      liveFeeMode: f.get("liveFeeMode") === "FIXED" ? "FIXED" : "COMMISSION",
      liveCommissionRate: Number(f.get("liveCommissionRate") ?? 10) || 0,
      liveMonthlyFee: String(f.get("liveMonthlyFee") ?? "").trim() ? Number(f.get("liveMonthlyFee")) : null,
    };
    if (await run(() => adminFetch(`/merchants/${m.id}`, { method: "PATCH", body }))) {
      setLiveEdit(null);
      reload();
    }
  }
  const liveLabel = (m: MerchantRow) =>
    !m.liveEnabled ? t("Non") : m.liveFeeMode === "FIXED" ? `${m.liveMonthlyFee != null ? fcfa(m.liveMonthlyFee) : "–"} / ${t("mois")}` : `${m.liveCommissionRate} %`;

  return (
    <div>
      <PageHeader
        icon="bag"
        title="Marchands"
        count={data?.length}
        description="Boutiques en ligne qui envoient leurs colis avec l'appli marchand : contre-remboursement encaissé par le livreur, reversé ici."
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Boutiques actives" value={data ? data.filter((m) => m.active).length : "–"} icon="store" />
        <StatTile label="Colis en cours" value={data ? data.reduce((s, m) => s + m.open, 0) : "–"} icon="box" />
        <StatTile label="Ramassages demandés" value={data ? recentPickups.length : "–"} hint="ces 6 dernières heures" icon="rider" />
        <StatTile label="À reverser" value={data ? fcfa(toPay.reduce((s, m) => s + m.balance, 0)) : "–"} hint={`${toPay.length} ${t("boutique(s)")}`} icon="wallet" />
      </div>
      <ErrorNote message={error ?? actionError} />
      {liveEdit && (
        <Card>
          <form
            key={liveEdit.id}
            onSubmit={(e) => {
              e.preventDefault();
              saveLive(liveEdit, new FormData(e.currentTarget));
            }}
            className="mb-4 grid gap-3 text-sm sm:grid-cols-2"
          >
            <p className="font-semibold sm:col-span-2">
              {t("Vente en live")} · {liveEdit.shopName}
            </p>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" name="liveEnabled" defaultChecked={liveEdit.liveEnabled} />
              {t("Pendant un live TikTok, la boutique note les acheteurs ; chacun reçoit un code à écrire au WhatsApp de Zedeka, qui livre le colis et encaisse.")}
            </label>
            <select name="liveFeeMode" defaultValue={liveEdit.liveFeeMode} className={input} aria-label={t("Tarif de la vente en live")}>
              <option value="COMMISSION">{t("Commission sur les ventes du live")}</option>
              <option value="FIXED">{t("Forfait mensuel")}</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <label>
                {t("Commission (%)")}
                <input name="liveCommissionRate" type="number" min={0} max={50} defaultValue={liveEdit.liveCommissionRate} className={input} />
              </label>
              <label>
                {t("Forfait (F / mois)")}
                <input name="liveMonthlyFee" type="number" min={0} max={1000000} defaultValue={liveEdit.liveMonthlyFee ?? ""} className={input} />
              </label>
            </div>
            <span className="flex gap-2 sm:col-span-2">
              <button className={button}>{t("Enregistrer")}</button>
              <button type="button" className={buttonGhost} onClick={() => setLiveEdit(null)}>
                {t("Annuler")}
              </button>
            </span>
          </form>
        </Card>
      )}
      <Card>
        <Tabs
          tabs={[
            { value: "boutiques" as const, label: "Boutiques", count: data?.length },
            { value: "reversements" as const, label: "Reversements" },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "boutiques" &&
          (!data ? (
            <Loading />
          ) : (
            <DataTable
              rows={data}
              rowKey={(m) => m.id}
              empty="Aucune boutique pour l'instant. Les marchands s'inscrivent depuis l'appli marchand (/marchand)."
              columns={[
                {
                  header: "Boutique",
                  mobile: "title",
                  cell: (m) => (
                    <span>
                      <span className="font-semibold">{m.shopName}</span>
                      <span className="block text-xs text-stone-500">
                        {m.owner ?? "–"} · {m.phone}
                      </span>
                    </span>
                  ),
                },
                {
                  header: "Statut",
                  mobile: "badge",
                  cell: (m) =>
                    m.active ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-800">{t("Active")}</span>
                    ) : (
                      <span className="rounded-full bg-stone-200 px-2 py-1 text-xs font-medium text-stone-700">{t("Suspendue")}</span>
                    ),
                },
                {
                  header: "Ramassage",
                  cell: (m) => (
                    <span className="text-sm">
                      {m.pickupAddress}
                      <span className="block text-xs text-stone-500">
                        {m.pickupDays.length ? m.pickupDays.map((d) => t(DAYS[d])).join(", ") : t("À la demande")}
                        {m.pickupTime ? ` · ${m.pickupTime}` : ""}
                        {m.pickupRequestedAt && ` · ${t("demandé")} ${formatTime(m.pickupRequestedAt)}`}
                      </span>
                    </span>
                  ),
                },
                { header: "Vente en live", cell: (m) => <span className="text-sm">{liveLabel(m)}</span> },
                { header: "Colis (30 j)", align: "right", cell: (m) => `${m.sent30d} · ${m.open} ${t("en cours")}` },
                {
                  header: "À reverser",
                  align: "right",
                  cell: (m) => (
                    <span className={m.balance < 0 ? "text-red-700" : ""}>
                      {m.balanceCount ? fcfa(m.balance) : "–"}
                      {m.payoutPhone && <span className="block text-xs text-stone-500">{m.payoutPhone}</span>}
                    </span>
                  ),
                },
                {
                  header: "",
                  cell: (m) => (
                    <span className="flex flex-wrap justify-end gap-2">
                      <a className={buttonGhost} href={telLink(m.phone)}>
                        {t("Appeler")}
                      </a>
                      <a className={buttonGhost} href={whatsappLink(m.phone)} target="_blank" rel="noreferrer">
                        WhatsApp
                      </a>
                      <a className={buttonGhost} href={`/admin/commandes?q=${encodeURIComponent(m.shopName)}`}>
                        {t("Colis")}
                      </a>
                      {director && m.balanceCount > 0 && (
                        <button className={button} onClick={() => payout(m)}>
                          {t("Reverser")}
                        </button>
                      )}
                      <button className={buttonGhost} onClick={() => setLiveEdit(m)}>
                        {t("Live")}
                      </button>
                      <button className={buttonGhost} onClick={() => toggle(m)}>
                        {m.active ? t("Suspendre") : t("Réactiver")}
                      </button>
                    </span>
                  ),
                },
              ]}
            />
          ))}
        {tab === "reversements" && <Payouts />}
      </Card>
      <div className="mt-4">
        <FavoriteLinks query="" kind="MERCHANT" title="Livreurs favoris des boutiques" />
      </div>
    </div>
  );
}

function Payouts() {
  const t = useT();
  const { data, error } = useAdmin<Payout[]>("/finance/merchant-payouts");
  if (!data) return error ? <ErrorNote message={error} /> : <Loading />;
  return (
    <DataTable
      rows={data}
      rowKey={(p) => p.id}
      empty="Aucun reversement pour l'instant."
      columns={[
        { header: "Boutique", mobile: "title", cell: (p) => <span className="font-semibold">{p.merchant.shopName}</span> },
        { header: "Montant", mobile: "badge", align: "right", cell: (p) => <span className={p.amount < 0 ? "text-red-700" : "font-semibold"}>{fcfa(p.amount)}</span> },
        { header: "Colis", align: "right", cell: (p) => p.orderCount },
        { header: "Date", cell: (p) => formatTime(p.createdAt) },
        { header: "Par", cell: (p) => p.paidBy ?? t("Directeur") },
      ]}
    />
  );
}

