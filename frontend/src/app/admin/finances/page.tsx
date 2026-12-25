"use client";

import { askConfirm } from "@/components/AlertDialog";
import { useState } from "react";
import { fcfa } from "@/lib/api";
import { adminFetch, formatTime } from "@/lib/admin";
import { DirectorEdits, button, buttonGhost, Card, ErrorNote, input, Loading, PageHeader } from "../ui";
import { useAction, useAdmin } from "../useAdmin";
import { currentLang, dateLocale } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { DepositsCard } from "./Deposits";
import { PartnerRemittancesCard } from "./PartnerRemittances";
import { MobileMoneyCard } from "./MobileMoney";
import { RefundsCard } from "./Refunds";

type Cash = {
  drivers: {
    id: string;
    name: string;
    phone: string;
    employment?: "STAFF" | "FREELANCE";
    cashHeld: number;
    earnings: number;
    advances: number;
    orders: { id: string; code: string; total: number }[];
  }[];
  history: { id: string; amount: number; note: string | null; createdAt: string; driver: { name: string }; _count: { orders: number } }[];
};

type Preview = { id: string; name: string; orderCount: number; orderTotal: number; commission: number; amountDue: number }[];

type Settlement = {
  id: string;
  periodStart: string;
  periodEnd: string;
  orderCount: number;
  orderTotal: number;
  commission: number;
  amountDue: number;
  paidAt: string | null;
  payoutMethod: "CASH" | "MOBILE_MONEY" | null;
  payoutPhone: string | null;
  payoutRef: string | null;
  paidBy: string | null;
  restaurant: { name: string; payoutPhone: string | null };
};

const day = (d: Date) => d.toISOString().slice(0, 10);
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(currentLang()), { timeZone: "UTC" });

export default function FinancePage() {
  const cash = useAdmin<Cash>("/finance/cash");
  const [range, setRange] = useState({ from: day(new Date(Date.now() - 6 * 86_400_000)), to: day(new Date()) });
  const preview = useAdmin<Preview>(`/finance/settlements/preview?from=${range.from}&to=${range.to}`);
  const settlements = useAdmin<Settlement[]>("/finance/settlements");
  const action = useAction();
  const t = useT();

  const collect = async (driverId: string, amount: number, name: string) => {
    // Montant négatif : le livreur a avancé aux restaurants plus que les espèces reçues, Zedeka le rembourse.
    const question =
      amount >= 0
        ? t("Confirmer la remise de {amount} par {name} ?", { amount: fcfa(amount), name })
        : t("Confirmer le remboursement de {amount} à {name} (plats payés aux restaurants) ?", { amount: fcfa(-amount), name });
    if (!(await askConfirm(question, t("Confirmer")))) return;
    action.run(async () => {
      await adminFetch("/finance/cash", { method: "POST", body: { driverId } });
      await cash.reload();
    });
  };

  const settle = (restaurantId: string) =>
    action.run(async () => {
      await adminFetch("/finance/settlements", { method: "POST", body: { restaurantId, ...range } });
      await Promise.all([preview.reload(), settlements.reload()]);
    });

  // Relevé réglé en espèces ou par mobile money (référence facultative) ; un second clic annule le règlement.
  const markPaid = (s: Settlement, method?: "CASH" | "MOBILE_MONEY", reference?: string) =>
    action.run(async () => {
      await adminFetch(`/finance/settlements/${s.id}`, { method: "PATCH", body: s.paidAt ? { paid: false } : { paid: true, method, reference } });
      await settlements.reload();
    });

  // Relevé versé depuis le compte marchand (Mixx by Yas ou Flooz, selon le numéro du commerce) : réglé quand
  // l'opérateur confirme l'envoi.
  const transfer = async (s: Settlement) => {
    if (!(await askConfirm(t("Verser {amount} à {name} au {phone} ?", { amount: fcfa(s.amountDue), name: s.restaurant.name, phone: s.restaurant.payoutPhone ?? "" }), t("Verser")))) return;
    action.run(async () => {
      await adminFetch(`/finance/settlements/${s.id}/transfer`, { method: "POST", body: {} });
      await settlements.reload();
    });
  };

  const held = cash.data?.drivers.filter((d) => d.orders.length > 0) ?? [];
  // Trois chiffres en haut : espèces chez les livreurs, restaurants sans dépôt, dépôts bas (écran validé le 25/12).
  const deposits = useAdmin<{ threshold: number; restaurants: { active: boolean; low: boolean }[] }>("/finance/deposits");
  const cashOut = held.reduce((n, d) => n + Math.max(0, d.cashHeld), 0);
  const noDeposit = deposits.data?.restaurants.filter((r) => !r.active).length;
  const low = deposits.data?.restaurants.filter((r) => r.active && r.low).length;

  return (
    <DirectorEdits>
      <PageHeader icon="wallet" title="Finances" description="Espèces à récupérer auprès des livreurs, relevés et versements aux restaurants." />
      <ErrorNote message={action.error ?? cash.error ?? preview.error ?? settlements.error} />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Kpi label="Espèces chez les livreurs" value={cash.data ? fcfa(cashOut) : "…"} hint={t("{n} livreur(s)", { n: held.length })} />
        <Kpi label="Restaurants sans dépôt" value={noDeposit ?? "…"} hint={t("Réglés par relevés")} />
        <Kpi
          label={deposits.data ? t("Dépôts sous {amount}", { amount: fcfa(deposits.data.threshold) }) : "Dépôts bas"}
          value={low ?? "…"}
          hint={low ? t("À recharger") : t("Aucune alerte")}
          alert={!!low}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
      <Card title="Espèces détenues par les livreurs">
        {!cash.data ? (
          <Loading />
        ) : held.length === 0 ? (
          <p className="text-sm text-stone-500">{t("Aucune somme à encaisser.")}</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {held.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-medium">{d.name}</p>
                  <p className="text-stone-500">
                    {t("{n} course(s) :", { n: d.orders.length })} {d.orders.map((o) => o.code).join(", ")}
                    {d.earnings > 0 && ` · ${t("part livreur {amount}", { amount: fcfa(d.earnings) })}`}
                    {d.advances > 0 && ` · ${t("plats payés aux restaurants {amount} (déduits)", { amount: fcfa(d.advances) })}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{d.cashHeld >= 0 ? fcfa(d.cashHeld) : t("À lui rembourser : {amount}", { amount: fcfa(-d.cashHeld) })}</span>
                  <button onClick={() => collect(d.id, d.cashHeld, d.name)} className={button}>
                    {d.cashHeld >= 0 ? t("Encaisser") : t("Rembourser")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {cash.data && cash.data.history.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-stone-600">{t("Dernières remises")}</summary>
            <ul className="mt-2 space-y-1">
              {cash.data.history.map((h) => (
                <li key={h.id} className="flex justify-between">
                  <span>
                    {formatTime(h.createdAt)} · {h.driver.name} · {t("{n} course(s)", { n: h._count.orders })}
                  </span>
                  <span>{fcfa(h.amount)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <DepositsCard />
      </div>

      <PartnerRemittancesCard />
      <RefundsCard />

      <Card title="Reversements aux restaurants (sans dépôt)">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          {t("Commandes livrées du")}
          <input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className={`${input} w-auto`} />
          {t("au")}
          <input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className={`${input} w-auto`} />
        </div>
        {!preview.data ? (
          <Loading />
        ) : preview.data.length === 0 ? (
          <p className="text-sm text-stone-500">{t("Rien à reverser sur cette période.")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-stone-500">
              <tr>
                <th className="py-1 font-normal">{t("Restaurant")}</th>
                <th className="py-1 text-right font-normal">{t("Cmd")}</th>
                <th className="py-1 text-right font-normal">{t("Ventes")}</th>
                <th className="py-1 text-right font-normal">{t("Commission")}</th>
                <th className="py-1 text-right font-normal">{t("À reverser")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {preview.data.map((r) => (
                <tr key={r.id} className="border-t border-stone-100">
                  <td className="py-2">{r.name}</td>
                  <td className="py-2 text-right">{r.orderCount}</td>
                  <td className="py-2 text-right">{fcfa(r.orderTotal)}</td>
                  <td className="py-2 text-right">{fcfa(r.commission)}</td>
                  <td className="py-2 text-right font-semibold">{fcfa(r.amountDue)}</td>
                  <td className="py-2 text-right">
                    <button onClick={() => settle(r.id)} className={buttonGhost}>
                      {t("Clôturer")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <MobileMoneyCard drivers={(cash.data?.drivers ?? []).filter((d) => d.employment === "FREELANCE")} />

      <Card title="Relevés">
        {!settlements.data ? (
          <Loading />
        ) : settlements.data.length === 0 ? (
          <p className="text-sm text-stone-500">{t("Aucun relevé pour l'instant.")}</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {settlements.data.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-medium">{s.restaurant.name}</p>
                  <p className="text-stone-500">
                    {shortDate(s.periodStart)} – {shortDate(s.periodEnd)} ·{" "}
                    {t("{n} commande(s) · ventes {sales} · commission {commission}", { n: s.orderCount, sales: fcfa(s.orderTotal), commission: fcfa(s.commission) })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{fcfa(s.amountDue)}</span>
                  {s.paidAt ? (
                    <>
                      <span className="text-stone-600">
                        {s.payoutMethod === "MOBILE_MONEY"
                          ? t("Mobile money au {phone}", { phone: s.payoutPhone ?? "" }) + (s.payoutRef ? ` · ${t("réf. {ref}", { ref: s.payoutRef })}` : "")
                          : t("Espèces")}
                      </span>
                      <button onClick={() => markPaid(s)} className={buttonGhost} title={t("Annuler le règlement")}>
                        {t("Payé le {date}", { date: shortDate(s.paidAt) })}
                      </button>
                    </>
                  ) : (
                    <PayButtons settlement={s} onPay={(method, reference) => markPaid(s, method, reference)} onTransfer={() => transfer(s)} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </DirectorEdits>
  );
}

// Régler un relevé : en espèces, ou par mobile money au numéro du commerce avec la référence de la transaction.
function PayButtons({ settlement, onPay, onTransfer }: { settlement: Settlement; onPay: (method: "CASH" | "MOBILE_MONEY", reference?: string) => void; onTransfer: () => void }) {
  const [mobile, setMobile] = useState(false);
  const t = useT();
  const phone = settlement.restaurant.payoutPhone;
  if (mobile)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onPay("MOBILE_MONEY", String(new FormData(e.currentTarget).get("reference") ?? "").trim() || undefined);
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="text-stone-600">{t("Au {phone}", { phone: phone ?? "" })}</span>
        <input name="reference" maxLength={60} placeholder={t("Référence (facultatif)")} className={`${input} w-40`} />
        <button className={button}>{t("Confirmer")}</button>
        <button type="button" onClick={() => setMobile(false)} className={buttonGhost}>
          {t("Annuler")}
        </button>
      </form>
    );
  return (
    <>
      <button onClick={() => onPay("CASH")} className={buttonGhost}>
        {t("Payé en espèces")}
      </button>
      <button onClick={() => setMobile(true)} disabled={!phone} title={phone ? undefined : t("Ajoutez le numéro mobile money dans la fiche du commerce")} className={button}>
        {t("Payé par mobile money")}
      </button>
      {settlement.amountDue > 0 && (
        <button onClick={onTransfer} disabled={!phone} title={phone ? t("Envoi depuis le compte marchand Zedeka") : t("Ajoutez le numéro mobile money dans la fiche du commerce")} className={button}>
          {t("Verser maintenant")}
        </button>
      )}
    </>
  );
}

function Kpi({ label, value, hint, alert = false }: { label: string; value: string | number; hint: string; alert?: boolean }) {
  const t = useT();
  return (
    <div className="rounded-xl border border-stone-200 bg-surface p-4">
      <p className="text-xs text-stone-500">{t(label)}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${alert ? "text-red-700" : ""}`}>{value}</p>
      <p className="text-xs text-stone-500">{hint}</p>
    </div>
  );
}
