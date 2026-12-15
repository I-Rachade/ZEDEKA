"use client";

import { useState } from "react";
import { askConfirm } from "@/components/AlertDialog";
import { fcfa } from "@/lib/api";
import { adminFetch, formatTime, roleOf, useStaff } from "@/lib/admin";
import { button, buttonGhost, Card, input, Loading } from "../ui";
import { useAction, useAdmin } from "../useAdmin";
import { useT } from "@/lib/i18n/client";

type Network = "MIXX" | "FLOOZ";
type Transfer = { id: string; kind: "RESTAURANT" | "DRIVER"; name: string; phone: string; network: Network; amount: number; status: "PENDING" | "SENT" | "FAILED" | "UNKNOWN"; failure: string | null; note: string | null; createdBy: string; createdAt: string };
type Payment = { id: string; orderCode: string; phone: string; network: Network; amount: number; status: string; createdAt: string };
type MobileState = { configured: boolean; live: boolean; transfers: Transfer[]; payments: Payment[] };
type Driver = { id: string; name: string; phone: string };

const NETWORK: Record<Network, string> = { MIXX: "Mixx by Yas", FLOOZ: "Flooz" };

// Compte marchand mobile money de Zedeka : paiements reçus des clients et versements envoyés (relevés des
// restaurants, livreurs indépendants). Écriture réservée à la direction, comme le reste des finances.
export function MobileMoneyCard({ drivers }: { drivers: Driver[] }) {
  const data = useAdmin<MobileState>("/finance/mobile");
  const action = useAction();
  const t = useT();
  const [form, setForm] = useState({ driverId: "", amount: "", network: "" as Network | "", note: "" });
  // Clé du versement en préparation (audit du 15 décembre 2026) : un double clic ou un renvoi ne verse pas deux fois.
  const [payKey, setPayKey] = useState(() => crypto.randomUUID());
  const director = roleOf(useStaff()) === "DIRECTOR";

  if (!data.data) return <Card title="Mobile money">{data.error ? <p className="text-sm text-red-700">{data.error}</p> : <Loading />}</Card>;
  const { configured, live, transfers, payments } = data.data;

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    action.run(async () => {
      const body = { amount: Number(form.amount), note: form.note, idempotencyKey: payKey, ...(form.network ? { network: form.network } : {}) };
      const url = `/finance/mobile/drivers/${form.driverId}/transfer`;
      try {
        await adminFetch(url, { method: "POST", body });
      } catch (err) {
        // Même livreur, même montant il y a moins de 10 minutes : on demande avant de verser encore.
        if (!(err instanceof Error) || !err.message.includes("confirmez")) throw err;
        if (!(await askConfirm(err.message, t("Verser encore")))) return;
        await adminFetch(url, { method: "POST", body: { ...body, confirm: true } });
      }
      setForm({ driverId: "", amount: "", network: "", note: "" });
      setPayKey(crypto.randomUUID());
      await data.reload();
    });
  };
  const refresh = (id: string) =>
    action.run(async () => {
      await adminFetch(`/finance/mobile/transfers/${id}/refresh`, { method: "POST", body: {} });
      await data.reload();
    });

  // Versement à l'état inconnu, vérifié sur le compte FedaPay : pas parti. Le relevé peut être versé à nouveau.
  const abandon = (id: string) =>
    action.run(async () => {
      const reason = window.prompt(t("Qu'avez-vous vérifié sur le compte FedaPay ? (le versement n'est pas parti)"));
      if (!reason) return;
      await adminFetch(`/finance/mobile/transfers/${id}/abandon`, { method: "POST", body: { reason } });
      await data.reload();
    });

  const statusLabel = (s: Transfer["status"]) => (s === "SENT" ? t("Envoyé") : s === "FAILED" ? t("Échoué") : s === "UNKNOWN" ? t("État inconnu") : t("En cours"));

  return (
    <Card title="Mobile money">
      {!configured ? (
        <p className="text-sm text-stone-600">{t("Pas encore branché : poser les secrets FEDAPAY_SECRET_KEY et FEDAPAY_WEBHOOK_SECRET, puis activer le mobile money dans les Réglages.")}</p>
      ) : (
        <p className={`mb-3 text-sm font-semibold ${live ? "text-emerald-700" : "text-amber-700"}`}>{live ? t("Compte réel : les versements envoient de l'argent.") : t("Mode test : aucun argent réel.")}</p>
      )}
      {action.error && <p className="mb-2 text-sm text-red-700">{action.error}</p>}

      {configured && (
        <form onSubmit={send} className="mb-4 flex flex-wrap items-end gap-2 text-sm">
          <select value={form.driverId} onChange={(e) => setForm({ ...form, driverId: e.target.value })} className={`${input} w-48`} required>
            <option value="">{t("Livreur indépendant")}</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.phone}
              </option>
            ))}
          </select>
          <input value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/\D/g, "") })} inputMode="numeric" placeholder={t("Montant (FCFA)")} className={`${input} w-32`} required />
          <select value={form.network} onChange={(e) => setForm({ ...form, network: e.target.value as Network | "" })} className={`${input} w-36`}>
            <option value="">{t("Réseau auto")}</option>
            <option value="MIXX">Mixx by Yas</option>
            <option value="FLOOZ">Flooz</option>
          </select>
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={200} placeholder={t("Motif (ex. gains du 1er au 7 déc.)")} className={`${input} w-64`} required />
          <button className={button}>
            {t("Verser")}
          </button>
        </form>
      )}

      <h3 className="mb-1 text-sm font-semibold">{t("Versements envoyés")}</h3>
      {transfers.length === 0 ? (
        <p className="mb-3 text-sm text-stone-500">{t("Aucun versement pour l'instant.")}</p>
      ) : (
        <ul className="mb-3 divide-y divide-stone-100">
          {transfers.map((tr) => (
            <li key={tr.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div>
                <p className="font-medium">
                  {tr.name} · {fcfa(tr.amount)}
                </p>
                <p className="text-stone-500">
                  {NETWORK[tr.network]} {tr.phone} · {formatTime(tr.createdAt)} · {tr.createdBy}
                  {tr.note ? ` · ${tr.note}` : ""}
                  {tr.failure ? ` · ${tr.failure}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={tr.status === "SENT" ? "text-emerald-700" : tr.status === "FAILED" || tr.status === "UNKNOWN" ? "text-red-700" : "text-amber-700"}>{statusLabel(tr.status)}</span>
                {(tr.status === "PENDING" || tr.status === "UNKNOWN") && (
                  <button onClick={() => refresh(tr.id)} className={buttonGhost}>
                    {t("Vérifier")}
                  </button>
                )}
                {tr.status === "UNKNOWN" && director && (
                  <button onClick={() => abandon(tr.id)} className={buttonGhost}>
                    {t("Pas parti")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mb-1 text-sm font-semibold">{t("Paiements reçus des clients")}</h3>
      {payments.length === 0 ? (
        <p className="text-sm text-stone-500">{t("Aucun paiement pour l'instant.")}</p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                {p.orderCode} · {NETWORK[p.network]} {p.phone} · {formatTime(p.createdAt)}
              </span>
              <span className={p.status === "APPROVED" ? "text-emerald-700" : p.status === "PENDING" ? "text-amber-700" : "text-stone-500"}>
                {fcfa(p.amount)} · {p.status === "APPROVED" ? t("Reçu") : p.status === "PENDING" ? t("En attente") : t("Non abouti")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
