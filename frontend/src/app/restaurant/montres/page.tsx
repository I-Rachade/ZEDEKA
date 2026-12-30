"use client";

import { askConfirm } from "@/components/AlertDialog";
import { useState } from "react";
import { button, buttonGhost, Card, Empty, ErrorNote, input, Loading, PageHeader } from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { formatTime } from "@/lib/admin";
import { restaurantFetch } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";

// Montres des serveurs (module, 29 décembre 2026) : le gérant ou la manageuse ajoute une montre, tape le code à
// 6 chiffres sur la montre, puis l'attribue à un serveur (changeable à chaque service). Backend : src/watches.ts.

type Watch = {
  id: string;
  name: string;
  waiterId: string | null;
  waiterName: string | null;
  platform: "WEAR_OS" | "WATCH_OS" | null;
  paired: boolean;
  lastSeenAt: string | null;
  battery?: number | null;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
};
type Data = { watches: Watch[]; waiters: { id: string; name: string }[]; exitCode?: string };

const PLATFORM: Record<string, string> = { WEAR_OS: "Android (Wear OS)", WATCH_OS: "Apple Watch" };
// Lue il y a moins de 2 min : la montre est allumée et connectée.
const online = (w: Watch) => !!w.lastSeenAt && Date.now() - new Date(w.lastSeenAt).getTime() < 2 * 60_000;

export default function WatchesPage() {
  const { data, error, reload } = useRestaurant<Data>("/watches");
  const action = useRestaurantAction();
  const [adding, setAdding] = useState(false);
  const t = useT();

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  const call = (path: string, method: string, body?: Record<string, unknown>) =>
    action.run(async () => {
      await restaurantFetch(path, { method, body });
      setAdding(false);
      await reload();
    });
  const remove = async (w: Watch) => {
    if (!(await askConfirm(t("Supprimer la montre {name} ?", { name: w.name }), t("Supprimer"), { destructive: true }))) return;
    call(`/watches/${w.id}`, "DELETE");
  };
  const newCode = async (w: Watch) => {
    if (w.paired && !(await askConfirm(t("Un nouveau code déconnecte cette montre. Continuer ?"), t("Nouveau code")))) return;
    call(`/watches/${w.id}/code`, "POST");
  };

  const newExitCode = async () => {
    if (!(await askConfirm(t("Changer le code de sortie ? L'ancien ne marchera plus."), t("Changer le code")))) return;
    call("/watches/exit-code", "POST");
  };

  const waiterSelect = (w: Watch | null) => (
    <select
      key={w ? `${w.id}-${w.waiterId ?? ""}` : "new"}
      name="waiterId"
      defaultValue={w?.waiterId ?? ""}
      onChange={w ? (e) => call(`/watches/${w.id}`, "PATCH", { waiterId: e.target.value || null }) : undefined}
      className={input}
      aria-label={t("Serveur")}
    >
      <option value="">{t("Aucun serveur (montre en attente)")}</option>
      {data.waiters.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        icon="watch"
        title="Montres des serveurs"
        count={data.watches.length}
        description="Chaque montre vibre et affiche les appels et demandes des tables de son serveur. Le serveur répond « J'arrive » au poignet."
        actions={
          !adding && (
            <button onClick={() => setAdding(true)} className={button}>
              <Icon name="plus" className="h-4 w-4" /> {t("Ajouter une montre")}
            </button>
          )
        }
      />
      <ErrorNote message={action.error} />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["1", "Installez l'appli « Zedeka Service » sur la montre (Android ou Apple Watch)."],
          ["2", "Ajoutez la montre ici et tapez sur la montre le code à 6 chiffres (valable 15 min)."],
          ["3", "Choisissez le serveur qui la porte. Changez-le à chaque service si la montre passe à un collègue."],
        ].map(([n, text]) => (
          <div key={n} className="rounded-xl border border-stone-200 bg-surface p-3 text-sm">
            <p className="font-semibold">{t("Étape {n}", { n })}</p>
            <p className="mt-1 text-stone-600">{t(text)}</p>
          </div>
        ))}
      </div>
      {data.exitCode && (
        <Card title="Mode kiosque" icon="watch">
          <p className="text-sm text-stone-600">
            {t("Les serveurs ne peuvent pas quitter l'appli sur la montre. Pour en sortir, maintenez 5 secondes le nom du serveur sur la montre, puis tapez ce code.")}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <p className="text-sm">
              {t("Code de sortie :")} <span className="font-mono text-2xl font-bold tracking-widest">{data.exitCode}</span>
            </p>
            <button onClick={newExitCode} className={buttonGhost}>
              {t("Changer le code")}
            </button>
          </div>
        </Card>
      )}
      {data.waiters.length === 0 && <p className="text-sm text-amber-800">{t("Aucun serveur dans l'équipe : ajoutez d'abord vos serveurs dans Équipe.")}</p>}

      {adding && (
        <Card title="Nouvelle montre" icon="plus">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              call("/watches", "POST", { name: String(f.get("name")).trim(), waiterId: String(f.get("waiterId") ?? "") || null });
            }}
            className="grid gap-3 sm:grid-cols-2"
          >
            <label className="text-sm">
              {t("Nom de la montre")}
              <input name="name" required maxLength={40} placeholder={t("Montre 1, Montre piscine…")} className={`${input} mt-1`} />
            </label>
            <label className="text-sm">
              {t("Serveur")}
              <div className="mt-1">{waiterSelect(null)}</div>
            </label>
            <div className="flex gap-2 sm:col-span-2">
              <button className={button}>{t("Ajouter")}</button>
              <button type="button" onClick={() => setAdding(false)} className={buttonGhost}>
                {t("Annuler")}
              </button>
            </div>
          </form>
        </Card>
      )}

      {data.watches.length === 0 ? (
        <Empty>{t("Aucune montre pour l'instant.")}</Empty>
      ) : (
        <div className="space-y-2">
          {data.watches.map((w) => (
            <Card key={w.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {w.name}
                    {w.paired ? (
                      <span className={`ml-2 rounded-full px-2 py-1 text-xs ${online(w) ? "bg-emerald-100 text-emerald-900" : "bg-stone-100 text-stone-700"}`}>
                        {online(w) ? t("Connectée") : t("Hors ligne")}
                      </span>
                    ) : (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-900">{t("Pas encore appairée")}</span>
                    )}
                  </p>
                  {w.platform && <p className="text-xs text-stone-500">{PLATFORM[w.platform]}</p>}
                  {w.battery != null && (
                    <p className={`text-xs ${w.battery < 20 ? "font-semibold text-red-700" : "text-stone-500"}`}>
                      {w.battery < 20 ? t("Batterie faible : {n} %", { n: w.battery }) : t("Batterie : {n} %", { n: w.battery })}
                    </p>
                  )}
                  {w.pairingCode && (
                    <p className="text-sm">
                      {t("Code à taper sur la montre :")} <span className="font-mono text-2xl font-bold tracking-widest">{w.pairingCode}</span>
                      <span className="block text-xs text-stone-500">{t("Valable jusqu'à {time}", { time: formatTime(w.pairingExpiresAt!) })}</span>
                    </p>
                  )}
                  <p className="text-xs text-stone-500">{w.lastSeenAt ? t("Dernière connexion : {date}", { date: formatTime(w.lastSeenAt) }) : t("Jamais connectée")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-56">{waiterSelect(w)}</div>
                  <button onClick={() => newCode(w)} className={buttonGhost}>
                    {t("Nouveau code")}
                  </button>
                  <button onClick={() => remove(w)} className={buttonGhost} aria-label={t("Supprimer")}>
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
