"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CallOverlay } from "@/components/VoiceCall";
import { Icon } from "@/components/panel/icons";
import { currentLang, dateLocale } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";
import { useLiveRefresh } from "@/lib/live";
import { directCallApi, useVoiceCall } from "@/lib/voiceCall";

// Appels directs dans l'appli (API src/directCall.ts) : « Appeler Zedeka », collègues salariés, appels de l'équipe.
// Écrans validés par Rachade le 28 décembre 2026 (maquettes plan-appels/ecrans).

type Fetcher = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
export type Contact = { key: string; name: string; detail: string | null; online: boolean | null };
export type RecentCall = { id: string; at: string; peer: { key: string; name: string }; outgoing: boolean; status: string; endReason: string | null; seconds: number | null };

const END: Record<string, string> = { HANGUP: "Terminé", DECLINED: "Refusé", MISSED: "Pas de réponse", CANCELLED: "Annulé", FAILED: "Interrompu" };
const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(currentLang()), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });
const length = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

// Un appel avec une personne choisie : on garde le même écran d'appel que l'appel client ↔ livreur.
export function useDirectCall(fetcher: Fetcher) {
  const [peer, setPeer] = useState<string | null>(null);
  const [want, setWant] = useState(false);
  const api = useMemo(() => (peer ? directCallApi(fetcher, peer) : null), [peer, fetcher]);
  const call = useVoiceCall(api);
  // Personne choisie puis « Appeler » : l'appel part dès que l'écran a les routes de cette personne.
  useEffect(() => {
    if (!want || !api || call.phase !== "idle") return;
    setWant(false);
    void call.call();
  }, [want, api, call]);
  const busy = call.phase !== "idle" && call.phase !== "ended";
  const busyRef = useRef(busy);
  busyRef.current = busy;
  // Adresse : avec=<personne> (écran ouvert depuis le bandeau, une notification ou une fiche), appeler=1.
  // Relue à chaque changement : le bandeau peut ouvrir cette page alors qu'elle est déjà affichée.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const avec = params.get("avec");
  const appeler = params.get("appeler") === "1";
  useEffect(() => {
    if (!avec || busyRef.current) return;
    setPeer(avec);
    if (appeler) {
      setWant(true);
      // L'appel part une fois : une page rechargée ne rappelle pas toute seule.
      router.replace(`${pathname}?avec=${encodeURIComponent(avec)}`);
    }
  }, [avec, appeler, router, pathname]);
  const dial = useCallback(
    (key: string) => {
      if (busy) return;
      call.dismiss();
      setPeer(key);
      setWant(true);
    },
    [busy, call],
  );
  return { peer, setPeer, call, dial, busy };
}

// Écran « Appels » des applis livreur, restaurant et marchand : « Appeler Zedeka », collègues, derniers appels.
type ScreenProps = { fetcher: Fetcher; subtitle?: string; note?: string; colleaguesNote?: string; colleaguesTitle?: string };
// Suspense : l'écran lit l'adresse (useSearchParams).
export function CallsScreen(props: ScreenProps) {
  return (
    <Suspense>
      <CallsScreenInner {...props} />
    </Suspense>
  );
}

function CallsScreenInner({ fetcher, subtitle, note, colleaguesNote, colleaguesTitle = "Collègues salariés" }: ScreenProps) {
  const t = useT();
  const { peer, call, dial, busy } = useDirectCall(fetcher);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [recent, setRecent] = useState<RecentCall[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    fetcher<Contact[]>("/calls/contacts").then(setContacts, (e: Error) => setError(e.message));
    fetcher<RecentCall[]>("/calls/recent").then(setRecent, () => {});
  }, [fetcher]);
  useLiveRefresh(load, { every: 20_000 });
  useEffect(() => {
    if (call.phase === "ended" || call.phase === "idle") load();
  }, [call.phase, load]);
  const team = contacts?.find((c) => c.key === "team") ?? null;
  const colleagues = contacts?.filter((c) => c.key !== "team") ?? [];
  const peerName = call.peer?.name ?? contacts?.find((c) => c.key === peer)?.name ?? t("Appel");

  return (
    <div className="min-h-full bg-stone-50 pb-8">
      <header className="bg-[#0f7a4a] px-5 pb-5 pt-5 text-white">
        <h1 className="text-2xl font-extrabold">{t("Appels")}</h1>
        <p className="mt-1 text-sm text-white/85">{t(subtitle ?? "Appel par Internet : les numéros restent cachés.")}</p>
      </header>
      <div className="space-y-3 px-4 py-4">
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {call.closed && peer && call.phase === "idle" && !call.error && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{t(call.closed)}</p>}
        {team && (
          <div className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white p-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#0a6a3f] text-lg font-extrabold text-white">Z</span>
            <div className="min-w-0 flex-1">
              <p className="font-bold">{t("Appeler Zedeka")}</p>
              <p className="text-[13px] text-stone-500">{t(team.detail ?? "")}</p>
            </div>
            <button type="button" onClick={() => dial("team")} disabled={busy} aria-label={t("Appeler Zedeka")} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#0a6a3f] text-white disabled:opacity-50">
              <Icon name="phone" className="h-5 w-5" />
            </button>
          </div>
        )}
        {note && <p className="px-2 text-center text-[12.5px] text-stone-500">{t(note)}</p>}

        {colleagues.length > 0 && (
          <>
            <h2 className="px-1 pt-2 text-[17px] font-extrabold">{t(colleaguesTitle)}</h2>
            {colleagues.map((c) => {
              // online null : pas d'état « en service » (équipe d'un restaurant), on peut toujours appeler.
              const reachable = c.online !== false;
              return (
              <div key={c.key} className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white p-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-emerald-50 font-extrabold text-[#0a6a3f]">{initials(c.name)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{c.name}</p>
                  <p className="text-[13px] text-stone-500">
                    {c.online === null ? (
                      t(c.detail ?? "")
                    ) : (
                      <>
                        <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${c.online ? "bg-green-600" : "bg-stone-300"}`} />
                        {c.online ? t("En service") : t("Hors service")}
                      </>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dial(c.key)}
                  disabled={busy || !reachable}
                  aria-label={t("Appeler {name}", { name: c.name })}
                  className={`grid h-12 w-12 shrink-0 place-items-center rounded-full text-white ${reachable ? "bg-[#0a6a3f]" : "bg-stone-300"} disabled:cursor-not-allowed`}
                >
                  <Icon name="phone" className="h-5 w-5" />
                </button>
              </div>
              );
            })}
            {colleaguesNote && <p className="px-2 text-center text-[12.5px] text-stone-500">{t(colleaguesNote)}</p>}
          </>
        )}

        {recent.length > 0 && (
          <>
            <h2 className="px-1 pt-2 text-[17px] font-extrabold">{t("Derniers appels")}</h2>
            {recent.map((r) => (
              <div key={r.id} className="rounded-2xl border border-stone-200 bg-white px-4 py-3">
                <p className="font-bold">{r.peer.name}</p>
                <p className="text-[13px] text-stone-500">
                  {r.outgoing ? t("Passé") : t("Reçu")} · {when(r.at)} · {r.seconds != null ? length(r.seconds) : r.endReason ? t(END[r.endReason] ?? "Terminé") : t("En cours")}
                </p>
              </div>
            ))}
          </>
        )}
      </div>
      <CallOverlay call={call} peer={peerName} />
    </div>
  );
}

// Bouton « Appeler dans l'appli » du back-office (fiche livreur, restaurant, boutique, marchand, commande) : ouvre la
// page « Appels » sur cette personne, qui lance l'appel.
export function AdminCallLink({ peer, label = "Appeler dans l'appli", className }: { peer: string; label?: string; className?: string }) {
  const t = useT();
  return (
    <a
      href={`/admin/appels?avec=${encodeURIComponent(peer)}&appeler=1`}
      className={className ?? "inline-flex items-center gap-2 rounded-xl bg-[#0a6a3f] px-4 py-2.5 text-sm font-bold text-white"}
    >
      <Icon name="phone" className="h-4 w-4" />
      {t(label)}
    </a>
  );
}
