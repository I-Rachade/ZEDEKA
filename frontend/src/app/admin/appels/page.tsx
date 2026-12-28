"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { CallOverlay } from "@/components/VoiceCall";
import { useDirectCall } from "@/components/DirectCalls";
import { Icon } from "@/components/panel/icons";
import { adminFetch } from "@/lib/admin";
import { currentLang, dateLocale } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { useLiveRefresh } from "@/lib/live";
import { Card, Empty, ErrorNote, Loading, PageHeader } from "../ui";

// Appels dans l'appli (API src/directCall.ts) : l'équipe appelle un livreur, un restaurant, une boutique ou un marchand
// (bouton « Appeler dans l'appli » des fiches, qui ouvre cette page avec ?avec=…&appeler=1), répond à « Appeler
// Zedeka », et voit le journal de tous les appels. Jamais la voix, jamais les numéros.

type Party = { key: string; name: string; member: string | null };
type LogRow = { id: string; at: string; from: Party; to: Party; status: string; endReason: string | null; seconds: number | null };

const END: Record<string, { label: string; tone: string }> = {
  HANGUP: { label: "Terminé", tone: "bg-emerald-50 text-emerald-800" },
  DECLINED: { label: "Refusé", tone: "bg-red-50 text-red-700" },
  MISSED: { label: "Pas de réponse", tone: "bg-amber-50 text-amber-800" },
  CANCELLED: { label: "Annulé", tone: "bg-stone-100 text-stone-600" },
  FAILED: { label: "Interrompu", tone: "bg-red-50 text-red-700" },
};
const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(currentLang()), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
const length = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// Suspense : la page lit l'adresse (useSearchParams).
export default function AdminCallsPage() {
  return (
    <Suspense>
      <AdminCalls />
    </Suspense>
  );
}

function AdminCalls() {
  const t = useT();
  const { peer, call, dial, busy } = useDirectCall(adminFetch);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    const q = peer ? `?avec=${encodeURIComponent(peer)}` : "";
    adminFetch<LogRow[]>(`/calls/log${q}`).then(setLog, (e: Error) => setError(e.message));
  }, [peer]);
  useLiveRefresh(load, { every: 20_000 });
  useEffect(() => {
    if (call.phase === "idle" || call.phase === "ended") load();
  }, [call.phase, load]);
  const name = call.peer?.name ?? t("Appel");

  return (
    <div className="space-y-4">
      <PageHeader icon="phone" title="Appels dans l'appli" description="Appels par Internet avec les livreurs, restaurants, boutiques et marchands. Les numéros restent cachés, la voix n'est pas enregistrée." />
      <ErrorNote message={error} />

      {peer && call.peer && (
        <Card>
          <div className="flex flex-wrap items-center gap-4">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-emerald-50 text-emerald-700">
              <Icon name="phone" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold">{call.peer.name}</p>
              <p className="text-sm text-stone-500">{call.peer.detail ? t(call.peer.detail) : ""}</p>
              {call.closed && <p className="mt-1 text-sm text-amber-800">{t(call.closed)}</p>}
            </div>
            <button type="button" onClick={() => dial(peer)} disabled={busy || !call.open} className="inline-flex items-center gap-2 rounded-xl bg-[#0a6a3f] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
              <Icon name="phone" className="h-4 w-4" />
              {t("Appeler dans l'appli")}
            </button>
          </div>
        </Card>
      )}

      <Card title={peer && call.peer ? t("Appels avec {name}", { name: call.peer.name }) : "Journal des appels"}>
        {!log ? (
          <Loading />
        ) : log.length === 0 ? (
          <Empty>{"Aucun appel pour l'instant."}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-stone-200 text-left text-stone-500">
                  <th className="px-2 py-2 font-medium">{t("Quand")}</th>
                  <th className="px-2 py-2 font-medium">{t("De")}</th>
                  <th className="px-2 py-2 font-medium">{t("Vers")}</th>
                  <th className="px-2 py-2 font-medium">{t("Membre de l'équipe")}</th>
                  <th className="px-2 py-2 font-medium">{t("Durée")}</th>
                  <th className="px-2 py-2 font-medium">{t("Fin")}</th>
                </tr>
              </thead>
              <tbody>
                {log.map((r) => {
                  const end = r.endReason ? END[r.endReason] : null;
                  return (
                    <tr key={r.id} className="border-b border-stone-100">
                      <td className="whitespace-nowrap px-2 py-2">{when(r.at)}</td>
                      <td className="px-2 py-2">{r.from.name}</td>
                      <td className="px-2 py-2">{r.to.name}</td>
                      <td className="px-2 py-2">{r.from.member ?? r.to.member ?? "—"}</td>
                      <td className="px-2 py-2 tabular-nums">{r.seconds != null ? length(r.seconds) : "—"}</td>
                      <td className="px-2 py-2">
                        {end ? (
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${end.tone}`}>{t(end.label)}</span>
                        ) : (
                          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">{r.status === "RINGING" ? t("Sonne") : t("En cours")}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <CallOverlay call={call} peer={name} />
    </div>
  );
}
