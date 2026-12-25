"use client";

import { useState } from "react";
import { fcfa } from "@/lib/api";
import { adminFetch, formatTime } from "@/lib/admin";
import { button, buttonGhost, Card, input, Loading } from "../ui";
import { useAction, useAdmin } from "../useAdmin";
import { useT } from "@/lib/i18n/client";

type Row = { id: string; name: string; active: boolean; deposited: number; consumed: number; balance: number; low: boolean; lastDepositAt: string | null };
type Deposits = { amount: number; threshold: number; restaurants: Row[] };
type Movement = { kind: "DEPOSIT" | "ORDER"; id: string; at: string; amount: number; note: string | null; code: string | null };

// Dépôt de Zedeka chez chaque restaurant : le restaurant se paie les plats des commandes livrées par un livreur salarié
// (payées à Zedeka) sur cette somme ; un livreur indépendant paie les plats sur place. On recharge pour revenir au montant habituel ; une correction (négative) demande un motif.
export function DepositsCard() {
  const data = useAdmin<Deposits>("/finance/deposits");
  const action = useAction();
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(0); // recharge enregistrée : relit les mouvements
  // Liste filtrée « Sans dépôt » / « Avec dépôt », 5 lignes puis « + N autres » (écran validé le 25/12).
  const [filter, setFilter] = useState<"WITH" | "WITHOUT" | null>(null);
  const [all, setAll] = useState(false);

  if (!data.data) return <Card title="Dépôts chez les restaurants">{data.error ? <p className="text-sm text-red-700">{data.error}</p> : <Loading />}</Card>;
  const { restaurants, threshold } = data.data;
  const without = restaurants.filter((r) => !r.active).length;
  const tab = filter ?? (restaurants.some((r) => r.active) ? "WITH" : "WITHOUT");
  const list = restaurants.filter((r) => (tab === "WITH" ? r.active : !r.active));
  const visible = all ? list : list.slice(0, 5);
  // Montant proposé : de quoi revenir au dépôt habituel (le dépôt complet pour un premier versement).
  const suggested = (r: Row) => (r.active ? Math.max(data.data!.amount - r.balance, 0) : data.data!.amount);

  const toggle = (r: Row) => {
    setOpen(open === r.id ? null : r.id);
    setAmount(String(suggested(r) || ""));
    setNote("");
  };

  const save = (r: Row) =>
    action.run(async () => {
      await adminFetch("/finance/deposits", { method: "POST", body: { restaurantId: r.id, amount: Number(amount), note: note.trim() || undefined } });
      await data.reload();
      setSaved((n) => n + 1);
      setAmount("");
      setNote("");
    });

  return (
    <Card title="Dépôts chez les restaurants">
      <p className="mb-3 text-sm text-stone-600">
        {t("Le restaurant se paie les plats des commandes livrées sur l'argent laissé par Zedeka. Alerte sous {threshold}.", { threshold: fcfa(threshold) })}
      </p>
      {action.error && <p className="mb-2 text-sm text-red-700">{action.error}</p>}
      {restaurants.length === 0 ? (
        <p className="text-sm text-stone-500">{t("Aucun restaurant actif.")}</p>
      ) : (
        <>
        <div className="mb-2 flex gap-2">
          {(
            [
              ["WITHOUT", t("Sans dépôt · {n}", { n: without })],
              ["WITH", t("Avec dépôt · {n}", { n: restaurants.length - without })],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={tab === v} onClick={() => (setFilter(v), setAll(false))} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${tab === v ? "bg-ink text-white" : "bg-stone-100 text-stone-700"}`}>
              {label}
            </button>
          ))}
        </div>
        <ul className="divide-y divide-stone-100">
          {visible.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{r.name}</p>
                  <p className="text-stone-500">
                    {r.active
                      ? t("Déposé {deposited} · utilisé {consumed}", { deposited: fcfa(r.deposited), consumed: fcfa(r.consumed) })
                      : t("Réglé par relevés")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {r.active && <span className={`font-semibold ${r.low ? "text-red-700" : ""}`}>{fcfa(r.balance)}</span>}
                  <button onClick={() => toggle(r)} className={r.low ? button : r.active ? buttonGhost : "px-2 py-1 font-semibold text-emerald-700 hover:underline"} aria-expanded={open === r.id}>
                    {r.active ? t("Recharger") : t("Faire un dépôt")}
                  </button>
                </div>
              </div>
              {open === r.id && (
                <div className="mt-2 space-y-2 rounded-xl bg-stone-50 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      aria-label={t("Montant (FCFA, négatif pour une correction)")}
                      placeholder={t("Montant (FCFA, négatif pour une correction)")}
                      className={`${input} w-40`}
                    />
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      aria-label={t("Note (qui a déposé, motif d'une correction)")}
                      placeholder={t("Note (qui a déposé, motif d'une correction)")}
                      className={`${input} min-w-0 flex-1`}
                    />
                    <button onClick={() => save(r)} disabled={!Number(amount)} className={button}>
                      {t("Enregistrer")}
                    </button>
                  </div>
                  <Movements key={saved} restaurantId={r.id} />
                </div>
              )}
            </li>
          ))}
        </ul>
        {!all && list.length > 5 && (
          <button type="button" onClick={() => setAll(true)} className="mt-1 text-sm font-semibold text-stone-500 hover:underline">
            {t("+ {n} autres", { n: list.length - 5 })}
          </button>
        )}
        </>
      )}
    </Card>
  );
}

function Movements({ restaurantId }: { restaurantId: string }) {
  const movements = useAdmin<Movement[]>(`/finance/deposits/${restaurantId}`);
  const t = useT();
  return (
    <>
      {!movements.data ? (
        <Loading />
      ) : movements.data.length === 0 ? (
        <p className="text-stone-500">{t("Aucun mouvement.")}</p>
      ) : (
        <ul className="space-y-1">
          {movements.data.map((m) => (
            <li key={`${m.kind}-${m.id}`} className="flex justify-between gap-2">
              <span>
                {formatTime(m.at)} · {m.kind === "ORDER" ? t("Commande {code}", { code: m.code ?? "" }) : (m.note ?? (m.amount >= 0 ? t("Dépôt Zedeka") : t("Correction")))}
              </span>
              <span className={m.amount < 0 ? "text-stone-700" : "text-emerald-700"}>
                {m.amount > 0 ? "+" : ""}
                {fcfa(m.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
