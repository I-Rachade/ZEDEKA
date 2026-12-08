"use client";

import { fcfa } from "@/lib/api";
import { adminFetch, formatTime } from "@/lib/admin";
import { buttonGhost, button, Card, Loading } from "../ui";
import { useAction, useAdmin } from "../useAdmin";
import { useT } from "@/lib/i18n/client";

type Row = { id: string; partner: string; code: string; orderId: string; courierName: string | null; deliveredAt: string | null; fee: number; amount: number; remittedAt: string | null; remittedBy: string | null };
type Remittances = { due: Row[]; totalDue: number; done: Row[] };

// Courses Zedeka livrées par les livreurs d'un partenaire (Asigame Live) : le partenaire reverse à Zedeka l'argent
// encaissé auprès du client, puis la course est marquée « versé » (décision de Rachade, 8 déc. 2026).
export function PartnerRemittancesCard() {
  const data = useAdmin<Remittances>("/finance/partner-remittances");
  const action = useAction();
  const t = useT();

  const mark = (r: Row, paid: boolean) =>
    action.run(async () => {
      await adminFetch(`/finance/partner-remittances/${r.id}`, { method: "POST", body: { paid } });
      await data.reload();
    });

  if (!data.data) return <Card title="Reversements des partenaires">{data.error ? <p className="text-sm text-red-700">{data.error}</p> : <Loading />}</Card>;
  const { due, totalDue, done } = data.data;
  // Rien à afficher tant qu'aucun livreur partenaire n'a livré de course Zedeka.
  if (due.length === 0 && done.length === 0) return null;

  return (
    <Card title="Reversements des partenaires">
      <p className="mb-3 text-sm text-stone-600">{t("Argent encaissé par les livreurs des partenaires, à reverser à Zedeka : {amount}.", { amount: fcfa(totalDue) })}</p>
      {action.error && <p className="mb-2 text-sm text-red-700">{action.error}</p>}
      {due.length === 0 ? (
        <p className="text-sm text-stone-500">{t("Tout est reversé.")}</p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {due.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div>
                <p className="font-medium">
                  {r.code} · {r.partner}
                </p>
                <p className="text-stone-500">
                  {r.courierName ?? "—"}
                  {r.deliveredAt && ` · ${formatTime(r.deliveredAt)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-semibold">{fcfa(r.amount)}</span>
                <button onClick={() => mark(r, true)} className={button}>
                  {t("Versé")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-stone-600">{t("Derniers reversements")}</summary>
          <ul className="mt-2 space-y-1">
            {done.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {r.code} · {r.partner} · {r.remittedAt && formatTime(r.remittedAt)}
                  {r.remittedBy && ` · ${r.remittedBy}`}
                </span>
                <span className="flex items-center gap-2">
                  {fcfa(r.amount)}
                  <button onClick={() => mark(r, false)} className={buttonGhost}>
                    {t("Annuler")}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
