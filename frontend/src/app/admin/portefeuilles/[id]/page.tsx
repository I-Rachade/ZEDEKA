"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { adminFetch, roleOf, useStaff } from "@/lib/admin";
import { fcfa } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { ENTRY_LABEL } from "@/lib/wallet";
import { useAction, useAdmin } from "../../useAdmin";
import { button, buttonDanger, buttonGhost, Card, ErrorNote, input, Loading, PageHeader } from "../../ui";

// Détail d'un solde : journal complet, correction (directeur seul), geler (directeur ou adjoint), dégeler (directeur).
type Entry = { id: string; kind: string; amount: number; heldDelta: number; balanceAfter: number | null; note: string | null; createdBy: string | null; createdAt: string; orderId: string | null };
type Data = {
  wallet: { id: string; ownerType: string; ownerName: string; balance: number; held: number; available: number; frozenAt: string | null; frozenReason: string | null; frozenBy: string | null };
  entries: Entry[];
  topups: { id: string; amount: number; phone: string; status: string; createdAt: string }[];
  payouts: { id: string; amount: number; phone: string; status: string; failure: string | null; createdAt: string }[];
};

// États des recharges et des retraits, en clair.
const STATUS: Record<string, string> = { PENDING: "En cours", SENT: "Envoyé", FAILED: "Non parti, recrédité", UNKNOWN: "En vérification", APPROVED: "Reçue", DECLINED: "Refusée", EXPIRED: "Expirée" };

// Clé aléatoire forte (crypto.randomUUID, disponible dans les navigateurs récents et en HTTPS).
const newKey = () => crypto.randomUUID();

export default function WalletDetailPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useAdmin<Data>(`/wallets/${id}`);
  const role = roleOf(useStaff());
  const director = role === "DIRECTOR";
  const action = useAction();
  // Une clé par correction préparée : un double clic n'écrit qu'une ligne.
  const [key, setKey] = useState(newKey);

  if (!data) return error ? <ErrorNote message={error} /> : <Loading />;
  const w = data.wallet;
  const when = (iso: string) => new Date(iso).toLocaleString("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  async function adjust(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amount = Number(f.get("amount"));
    if (!window.confirm(t("Corriger ce solde de {amount} ?", { amount: fcfa(amount) }))) return;
    const ok = await action.run(async () => {
      await adminFetch(`/wallets/${id}/adjust`, { method: "POST", body: { amount, note: String(f.get("note") ?? ""), idempotencyKey: key } });
      await reload();
    });
    if (ok) setKey(newKey());
  }

  async function freeze(on: boolean) {
    const reason = window.prompt(on ? t("Motif du gel ?") : t("Motif du dégel ?"));
    if (!reason) return;
    await action.run(async () => {
      await adminFetch(`/wallets/${id}/${on ? "freeze" : "unfreeze"}`, { method: "POST", body: { reason } });
      await reload();
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader icon="wallet" title={w.ownerName} description={t("Solde {balance} · disponible {available} · bloqué {held}", { balance: fcfa(w.balance), available: fcfa(w.available), held: fcfa(w.held) })} />
      {w.frozenAt && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{t("Gelé le {date} par {by} : {reason}", { date: when(w.frozenAt), by: w.frozenBy ?? "—", reason: w.frozenReason ?? "" })}</p>}
      <ErrorNote message={action.error} />

      <div className="flex flex-wrap gap-2">
        {!w.frozenAt && (role === "DIRECTOR" || role === "DEPUTY") && (
          <button className={buttonDanger} onClick={() => freeze(true)}>
            {t("Geler")}
          </button>
        )}
        {w.frozenAt && director && (
          <button className={buttonGhost} onClick={() => freeze(false)}>
            {t("Dégeler")}
          </button>
        )}
      </div>

      {director && (
        <Card title="Correction (directeur)" icon="edit">
          <form onSubmit={adjust} className="grid gap-2 md:grid-cols-[200px_1fr_auto]">
            <input name="amount" inputMode="numeric" placeholder={t("Montant (ex. -500)")} className={input} required />
            <input name="note" placeholder={t("Motif (5 caractères au moins)")} minLength={5} className={input} required />
            <button className={button}>{t("Corriger")}</button>
          </form>
        </Card>
      )}

      <Card title="Journal" icon="receipt">
        <ul className="divide-y divide-stone-100 text-sm">
          {data.entries.map((e) => (
            <li key={e.id} className="flex justify-between gap-3 py-2">
              <span>
                <span className="font-medium">{t(ENTRY_LABEL[e.kind] ?? e.kind)}</span>
                <span className="block text-xs text-stone-500">
                  {when(e.createdAt)} · {e.createdBy ?? "—"}
                  {e.note ? ` · ${e.note}` : ""}
                </span>
              </span>
              <span className="text-right">
                {e.amount !== 0 && <span className="font-semibold">{`${e.amount > 0 ? "+" : ""}${fcfa(e.amount)}`}</span>}
                {e.heldDelta !== 0 && <span className="block text-xs text-stone-500">{t("bloqué {delta}", { delta: `${e.heldDelta > 0 ? "+" : ""}${fcfa(e.heldDelta)}` })}</span>}
                {e.balanceAfter != null && <span className="block text-xs text-stone-500">{t("solde {amount}", { amount: fcfa(e.balanceAfter) })}</span>}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {(data.topups.length > 0 || data.payouts.length > 0) && (
        <Card title="Recharges et retraits" icon="send">
          <ul className="divide-y divide-stone-100 text-sm">
            {data.topups.map((x) => (
              <li key={x.id} className="flex justify-between py-2">
                <span>
                  {t("Recharge du solde")} · {x.phone}
                  <span className="block text-xs text-stone-500">{when(x.createdAt)}</span>
                </span>
                <span>
                  {fcfa(x.amount)} · {t(STATUS[x.status] ?? x.status)}
                </span>
              </li>
            ))}
            {data.payouts.map((x) => (
              <li key={x.id} className="flex justify-between py-2">
                <span>
                  {t("Retrait d'argent")} · {x.phone}
                  <span className="block text-xs text-stone-500">
                    {when(x.createdAt)}
                    {x.failure ? ` · ${x.failure}` : ""}
                  </span>
                </span>
                <span>
                  {fcfa(x.amount)} · {t(STATUS[x.status] ?? x.status)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
