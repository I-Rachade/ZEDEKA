"use client";

import { fcfa } from "@/lib/api";
import { adminFetch, formatTime, roleOf, useStaff } from "@/lib/admin";
import { button, Card, Loading } from "../ui";
import { useAction, useAdmin } from "../useAdmin";
import { useT } from "@/lib/i18n/client";

type Refund = {
  orderId: string;
  amount: number;
  reason: string;
  dueAt: string;
  refundedAt: string | null;
  refundRef: string | null;
  refundedBy: string | null;
  order: { code: string; customerName: string; customerPhone: string };
};
type Refunds = { due: Refund[]; totalDue: number; done: Refund[] };

// À rembourser (audit du 15 décembre 2026) : commandes annulées mais payées en mobile money, ou modifiées après
// paiement. Le remboursement se fait sur le téléphone du client, puis on le marque ici (direction, adjoint,
// managerins ; le comptable voit la liste).
export function RefundsCard() {
  const data = useAdmin<Refunds>("/refunds");
  const action = useAction();
  const t = useT();
  const marks = ["DIRECTOR", "DEPUTY", "MANAGER"].includes(roleOf(useStaff()));

  const done = (r: Refund) =>
    action.run(async () => {
      const reference = window.prompt(t("Rembourser {amount} à {name} ({phone}). Référence de la transaction (facultatif) :", { amount: fcfa(r.amount), name: r.order.customerName, phone: r.order.customerPhone }));
      if (reference === null) return;
      await adminFetch(`/refunds/${r.orderId}/refunded`, { method: "POST", body: reference.trim() ? { reference: reference.trim() } : {} });
      await data.reload();
    });

  if (!data.data) return <Card title="À rembourser">{data.error ? <p className="text-sm text-red-700">{data.error}</p> : <Loading />}</Card>;
  const { due, totalDue, done: history } = data.data;
  if (due.length === 0 && history.length === 0) return null;

  return (
    <Card title="À rembourser">
      <p className="mb-3 text-sm text-stone-600">{t("Argent à rendre aux clients : {amount}.", { amount: fcfa(totalDue) })}</p>
      {action.error && <p className="mb-2 text-sm text-red-700">{action.error}</p>}
      {due.length === 0 ? (
        <p className="text-sm text-stone-500">{t("Rien à rembourser.")}</p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {due.map((r) => (
            <li key={r.orderId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div>
                <p className="font-medium">
                  {r.order.code} · {r.order.customerName} · {r.order.customerPhone}
                </p>
                <p className="text-stone-500">
                  {r.reason} · {formatTime(r.dueAt)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-semibold">{fcfa(r.amount)}</span>
                {marks && (
                  <button onClick={() => done(r)} className={button}>
                    {t("Marquer remboursé")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {history.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-stone-600">{t("Déjà remboursés")}</summary>
          <ul className="mt-2 divide-y divide-stone-100">
            {history.map((r) => (
              <li key={r.orderId} className="py-1.5 text-stone-600">
                {r.order.code} · {fcfa(r.amount)} · {r.refundedAt && formatTime(r.refundedAt)} · {r.refundedBy}
                {r.refundRef ? ` · ${r.refundRef}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
