"use client";

import { useCallback, useEffect, useState } from "react";
import { button, Card, ErrorNote, input, Loading } from "@/components/panel/ui";
import { useI18n, useT } from "@/lib/i18n/client";

// Page du serveur local d'un commerce (serveur-local/README.md) : relier le serveur à son restaurant, sa boutique ou son marchand, avec le code
// donné par l'équipe Zedeka, puis suivre la synchronisation avec le cloud. Ouverte sans connexion : au premier
// démarrage, le serveur n'a encore aucun compte (ils arrivent du cloud avec le premier téléchargement).

type Status = {
  name: string;
  version: string;
  addresses: string[];
  paired: boolean;
  revoked: boolean;
  owner: { kind: "restaurant" | "merchant"; id: string; name: string } | null;
  online: boolean;
  snapshotDone: boolean;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastError: string | null;
  pending: number;
};

export default function LocalServerPage() {
  const t = useT();
  const { locale } = useI18n();
  const [status, setStatus] = useState<Status | null | undefined>(undefined);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/box/status", { cache: "no-store" }).catch(() => null);
    setStatus(res?.ok ? ((await res.json()) as Status) : null);
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [load]);

  const post = async (path: string, body?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const json = (await res.json().catch(() => ({}))) as Status & { error?: string };
      if (!res.ok) throw new Error(json.error ?? t("Erreur, réessayez"));
      setStatus((s) => (s ? { ...s, ...json } : s));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Erreur, réessayez"));
    } finally {
      setBusy(false);
    }
  };

  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Africa/Lome" }) : t("jamais");

  if (status === undefined) return <Loading />;

  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 py-8">
      <h1 className="text-xl font-bold">{t("Serveur local")}</h1>
      {status === null ? (
        <Card title="Pas de serveur local ici" icon="globe">
          <p className="text-sm text-stone-600">{t("Cette page s'ouvre sur le PC ou la caisse où le serveur local Zedeka est installé.")}</p>
        </Card>
      ) : (
        <>
          <Card title={status.name} icon="globe">
            <p className="text-sm text-stone-600">
              {t("Version {v}.", { v: status.version })}{" "}
              {status.addresses.length > 0 && (
                <>
                  {t("Adresse à saisir sur les autres appareils :")} <strong className="tabular-nums">{status.addresses.join(", ")}</strong>
                </>
              )}
            </p>
          </Card>

          {!status.paired ? (
            <Card title="Relier au commerce" icon="shield">
              {status.revoked && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t("Ce serveur a été retiré par l'équipe Zedeka. Demandez un nouveau code pour le relier à nouveau.")}</p>}
              <p className="mb-3 text-sm text-stone-600">{t("Demandez un code à l'équipe Zedeka (valable 1 heure). Il faut Internet pour cette étape seulement.")}</p>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void post("/api/box/pair", { code, name: name || undefined });
                }}
              >
                <label className="block text-sm font-medium">
                  {t("Code à 8 caractères")}
                  <input className={`${input} mt-1 font-mono uppercase tracking-widest`} value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))} autoComplete="off" required />
                </label>
                <label className="block text-sm font-medium">
                  {t("Nom de ce serveur (facultatif)")}
                  <input className={`${input} mt-1`} value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder={t("ex. PC de la caisse")} />
                </label>
                <button type="submit" className={button} disabled={busy || code.length !== 8}>
                  {busy ? t("Connexion…") : t("Relier")}
                </button>
              </form>
            </Card>
          ) : (
            <Card title="Synchronisation" icon="refresh">
              <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-stone-500">{t("Commerce")}</dt>
                <dd className="font-semibold">{status.owner?.name ?? "—"}</dd>
                <dt className="text-stone-500">{t("Internet")}</dt>
                <dd className={status.online ? "font-semibold text-emerald-700" : "font-semibold text-amber-700"}>{status.online ? t("connecté") : t("coupé : tout marche sur place, l'envoi reprendra seul")}</dd>
                <dt className="text-stone-500">{t("En attente d'envoi")}</dt>
                <dd className="tabular-nums">{t("{n} changement(s)", { n: status.pending })}</dd>
                <dt className="text-stone-500">{t("Dernier envoi")}</dt>
                <dd>{when(status.lastPushAt)}</dd>
                <dt className="text-stone-500">{t("Dernière réception")}</dt>
                <dd>{when(status.lastPullAt)}</dd>
              </dl>
              {!status.snapshotDone && <p className="mt-3 text-sm text-stone-600">{t("Premier téléchargement des données du restaurant en cours…")}</p>}
              {status.lastError && status.online && <p className="mt-3 text-sm text-red-700">{status.lastError}</p>}
              <button type="button" className={`${button} mt-4`} disabled={busy} onClick={() => void post("/api/box/sync")}>
                {busy ? t("Synchronisation…") : t("Synchroniser maintenant")}
              </button>
            </Card>
          )}
          <ErrorNote message={error} />
        </>
      )}
    </div>
  );
}
