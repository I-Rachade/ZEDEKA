"use client";

import AppUpdate from "@/components/AppUpdate";
import type { UpdateLevel, VersionReport } from "@/lib/appVersion";
import Link from "next/link";
import { IncomingCallBanner } from "@/components/VoiceCall";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useOnline } from "@/components/AppRuntime";
import { Icon, type IconName } from "@/components/panel/icons";
import { useRinging, useWakeLock } from "@/components/panel/partner";
import { driverFetch, flushQueue, pendingSteps, useDriverSession, useQueue, type Current, readDriverIncoming } from "@/lib/driver";
import { tr } from "@/lib/i18n";
import { inTeamApp } from "@/lib/native";
import { useT } from "@/lib/i18n/client";
import { adaptiveInterval, onRealtime, ticketFrom, useRealtime } from "@/lib/realtime";
import OfferAlarm from "./OfferAlarm";
import ZedOfferAlarm from "./zed/ZedOfferAlarm";

const reportVersion = (body: VersionReport) => driverFetch<{ level: UpdateLevel }>("/app-version", { method: "POST", body });

const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: "/livreur", label: "Courses", icon: "rider" },
  { href: "/livreur/especes", label: "Espèces", icon: "wallet" },
  // Appels dans l'appli : « Appeler Zedeka » et collègues salariés (écran validé le 28/12).
  { href: "/livreur/appels", label: "Appels", icon: "phone" },
  { href: "/livreur/gains", label: "Gains", icon: "chart" },
  { href: "/livreur/profil", label: "Profil", icon: "user" },
];
// Livreur salarié : « Équipe » (qui fait quoi, statut) à la place de « Gains » (salaire fixe), plan des 3 applis du
// 31 décembre 2026. Les indépendants gardent leurs onglets et ne voient pas l'équipe.
// Étape 4 : « Messages » (conversation de l'équipe) à la place de « Espèces », gardé dans Profil > Plus.
const STAFF_TABS: typeof TABS = [
  { href: "/livreur", label: "Courses", icon: "rider" },
  { href: "/livreur/equipe", label: "Équipe", icon: "team" },
  { href: "/livreur/messages", label: "Messages", icon: "chat" },
  { href: "/livreur/appels", label: "Appels", icon: "phone" },
  { href: "/livreur/profil", label: "Profil", icon: "user" },
];

const PUBLIC = ["/livreur/connexion", "/livreur/candidature", "/livreur/inscription", "/livreur/zed/inscription"];
const POLL_MS = 10_000;
// Disponible pour les Zed : un appel n'a que 15 s, on regarde toutes les 3 s.
const ZED_POLL_MS = 3_000;
const LOCATION_MS = 30_000;
const RETRY_MS = 30_000;
// Disponible pour les Zed : position plus fréquente, l'appel va au conducteur le plus proche (1 km).
const ZED_LOCATION_MS = 10_000;

type Ctx = { current: Current | null; reload: () => Promise<void>; notice: string | null; setNotice: (n: string | null) => void };
const DriverContext = createContext<Ctx>({ current: null, reload: async () => {}, notice: null, setNotice: () => {} });
export const useDriver = () => useContext(DriverContext);

// Position envoyée toutes les 30 s tant qu'une course est en cours (10 s en mode Zed).
function useLocationReporter(orderId: string | null, zed = false) {
  const last = useRef<GeolocationPosition | null>(null);
  useEffect(() => {
    if ((!orderId && !zed) || !("geolocation" in navigator)) return;
    const watch = navigator.geolocation.watchPosition(
      (p) => (last.current = p),
      () => {},
      { enableHighAccuracy: true, maximumAge: 20_000, timeout: 30_000 },
    );
    const send = () => {
      const p = last.current;
      if (!p) return;
      driverFetch("/location", { method: "POST", body: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, orderId: orderId ?? undefined } }).catch(() => {});
    };
    const first = setTimeout(send, zed ? 1000 : 3000);
    const timer = setInterval(send, zed ? ZED_LOCATION_MS : LOCATION_MS);
    return () => {
      navigator.geolocation.clearWatch(watch);
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [orderId, zed]);
}

export default function DriverShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const session = useDriverSession();
  const online = useOnline();
  const queue = useQueue();
  const isPublic = PUBLIC.some((p) => pathname.startsWith(p));
  const [ready, setReady] = useState(false);
  const [current, setCurrent] = useState<Current | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const t = useT();
  // Course attribuée d'office (annoncée par le serveur, champ forced) : bandeau et sonnerie jusqu'à « Voir ».
  const [assigned, setAssigned] = useState<{ id: string; code: string } | null>(null);
  const known = useRef<Set<string> | null>(null);
  const soundBlocked = useRinging(Boolean(assigned));

  useEffect(() => setReady(true), []);
  useEffect(() => {
    if (ready && !session && !isPublic) router.replace("/livreur/connexion");
  }, [ready, session, isPublic, router]);

  const reload = useCallback(async () => {
    if (!session) return;
    try {
      setCurrent(await driverFetch<Current>("/current"));
    } catch {
      // hors réseau : on garde le dernier état connu
    }
  }, [session]);

  // Temps réel : course proposée, retirée, commande prête ou annulée, relue aussitôt.
  useRealtime(session && !isPublic ? ticketFrom(driverFetch) : null, session?.token ?? null);

  const zedWaiting = Boolean(current?.zed?.available && !current.zed.ride);
  // Interrogation régulière (vaut aussi signe de vie pour le passage automatique hors ligne).
  useEffect(() => {
    if (!session || isPublic) return;
    reload();
    // Temps réel ouvert : propositions et changements arrivent par le serveur, relecture de secours toutes les 20 s
    // (toujours bien sous les 30 min du passage automatique hors ligne).
    const stopTimer = adaptiveInterval(reload, zedWaiting ? ZED_POLL_MS : POLL_MS, zedWaiting ? ZED_POLL_MS : 20_000);
    const onVisible = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onVisible);
    const stopLive = onRealtime(reload);
    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", onVisible);
      stopLive();
    };
  }, [session, isPublic, reload, zedWaiting]);

  // Au retour du réseau (ou à la reconnexion du livreur), ses étapes en attente partent dans l'ordre. Serveur
  // indisponible : elles restent en file, nouvel essai 30 s plus tard.
  const queued = queue.length;
  useEffect(() => {
    if (!session || !online || !queued) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const run = () =>
      flushQueue().then((errors) => {
        if (stopped) return;
        if (errors.length) setNotice(tr("Étape refusée par le serveur : {errors}", { errors: errors.join(" · ") }));
        reload();
        if (pendingSteps()) retry = setTimeout(run, RETRY_MS);
      });
    run();
    return () => {
      stopped = true;
      clearTimeout(retry);
    };
  }, [session, online, queued, reload]);

  const active = current?.active ?? [];
  // Course attribuée d'office (livreurs salariés) : elle arrive directement dans « en cours », sans offre à accepter.
  // Le serveur le dit (forced) ; une course acceptée par le livreur ou un retrait réservé qui commence ne l'est pas.
  useEffect(() => {
    if (!current) return;
    const ids = new Set(current.active.map((o) => o.id));
    if (known.current) {
      const fresh = current.active.find((o) => o.forced && !known.current!.has(o.id));
      if (fresh) setAssigned({ id: fresh.id, code: fresh.code });
    }
    // Course retirée par la répartition entre-temps : plus rien à annoncer.
    setAssigned((a) => (a && ids.has(a.id) ? a : null));
    known.current = ids;
  }, [current]);
  // Course ouverte (par « Voir », la liste ou la notification) : l'annonce est finie pour de bon.
  useEffect(() => {
    if (pathname.startsWith("/livreur/course/")) setAssigned((a) => (a && pathname === `/livreur/course/${a.id}` ? null : a));
  }, [pathname]);
  const tracked = active.find((o) => o.status === "PICKED_UP") ?? active[0];
  const zedOn = Boolean(current?.zed?.available || current?.zed?.ride);
  useLocationReporter(tracked?.id ?? null, zedOn);
  useWakeLock(Boolean(session && (current?.online || active.length || zedOn)));

  if (isPublic)
    return (
      <main id="contenu" className="mx-auto min-h-screen max-w-md app-bg">
        {children}
      </main>
    );
  if (!ready || !session) return <div className="min-h-screen bg-stone-50" />;

  const isActive = (href: string) =>
    href === "/livreur" ? pathname === "/livreur" || pathname.startsWith("/livreur/course") || pathname.startsWith("/livreur/zed") : pathname.startsWith(href);

  return (
    <DriverContext.Provider value={{ current, reload, notice, setNotice }}>
      <div className="mx-auto min-h-screen max-w-md overflow-x-clip app-bg pb-[calc(4.5rem+env(safe-area-inset-bottom))]">
        {!online && (
          <p role="status" className="sticky top-0 z-40 bg-night px-4 py-2 text-center text-sm text-white">
            {t("Pas de réseau.")}{" "}
            {queued ? t("{n} étape(s) en attente, envoi automatique au retour du réseau.", { n: queued }) : t("Vos étapes seront envoyées au retour du réseau.")}
          </p>
        )}
        {online && queued > 0 && <p className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">{t("Envoi de {n} étape(s) en attente…", { n: queued })}</p>}
        {notice && (
          <div className="flex items-start gap-2 bg-red-50 px-4 py-2 text-sm text-red-800">
            <p className="flex-1">{notice}</p>
            <button onClick={() => setNotice(null)} aria-label={t("Fermer")} className="shrink-0">
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>
        )}
        {inTeamApp() && current && current.employment !== "STAFF" && (
          <p role="status" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
            {t("L'appli Zedeka Équipe est faite pour les livreurs salariés. Livreur indépendant : utilisez l'appli Zedeka Livreur.")}
          </p>
        )}
        {assigned && (
          <div role="alert" className="flex items-center gap-2 bg-emerald-600 px-4 py-3 text-sm text-white">
            <p className="flex-1">
              {t("Course attribuée par le dispatch :")} <strong>{assigned.code}</strong>
              {soundBlocked && <span className="block text-xs text-emerald-50">{t("Touchez l'écran une fois pour activer la sonnerie.")}</span>}
            </p>
            <Link href={`/livreur/course/${assigned.id}`} onClick={() => setAssigned(null)} className="rounded-full bg-surface px-3 py-1 font-semibold text-emerald-800">
              {t("Voir")}
            </Link>
            <button onClick={() => setAssigned(null)} aria-label={t("Fermer")} className="shrink-0">
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>
        )}
        <main id="contenu">{children}</main>
        {/* Appel du client, de l'équipe ou d'un collègue dans l'appli, où que soit le livreur dans l'appli. */}
        <IncomingCallBanner read={readDriverIncoming} />
        <AppUpdate report={reportVersion} />
        {current?.zed?.offer && !current.offers[0] && <ZedOfferAlarm key={current.zed.offer.id} offer={current.zed.offer} serverTime={current.serverTime} onDone={reload} />}
        {current?.offers[0] && <OfferAlarm key={current.offers[0].id} offer={current.offers[0]} serverTime={current.serverTime} onDone={reload} />}
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-surface pb-[env(safe-area-inset-bottom)]">
          <ul className={`mx-auto grid max-w-md ${current?.deliveries === false && current?.employment !== "STAFF" ? "grid-cols-4" : "grid-cols-5"}`}>
            {(current?.employment === "STAFF" ? STAFF_TABS : TABS).filter((tab) => current?.deliveries !== false || tab.href !== "/livreur/especes").map((tab) => (
              <li key={tab.href}>
                <Link
                  href={tab.href}
                  aria-current={isActive(tab.href) ? "page" : undefined}
                  className={`flex flex-col items-center gap-1 py-2 text-xs ${isActive(tab.href) ? "font-semibold text-emerald-700" : "text-stone-500"}`}
                >
                  <span className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${isActive(tab.href) ? "bg-emerald-100" : ""}`}>
                    <Icon name={tab.icon} className="h-6 w-6" />
                  </span>
                  {t(tab.label)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </DriverContext.Provider>
  );
}
