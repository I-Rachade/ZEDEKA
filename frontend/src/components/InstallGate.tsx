"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "@/lib/i18n/client";
import { INSTALLED_KEY, installEvent, isIos, markInstalled, promptInstall, standalone, subscribeInstall } from "@/components/AppRuntime";

// Écran d'accueil de chaque visite sur le site : proposer d'installer Zedeka (appli web, sans store) avant de l'utiliser.
// Jamais affiché quand Zedeka est déjà sur l'écran d'accueil : ouverte en plein écran, installation retenue dans ce
// navigateur (appinstalled), ou trouvée par getInstalledRelatedApps (Chrome Android). « Continuer sur le web » le ferme
// jusqu'à la prochaine visite (onglet fermé puis rouvert).
export const INSTALL_GATE_KEY = "zedeka.installGate";

// Les espaces pros ont leur propre installation ; l'écran du bureau et la page hors ligne n'en ont pas besoin.
// Borne et écran client de la borne : appareils du restaurant face aux clients, jamais d'invitation à installer.
const SKIP = /^\/(livreur|equipe|restaurant|admin|borne|ecran|ecran-technique|marchand|hors-ligne)(\/|$)/;

type Related = { platform: string; url?: string };

const mobile = () => /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || isIos();

function seen(key: string, store: "local" | "session") {
  try {
    return (store === "local" ? localStorage : sessionStorage).getItem(key) === "true";
  } catch {
    return false;
  }
}

export default function InstallGate() {
  const t = useT();
  const pathname = usePathname();
  const event = useSyncExternalStore(subscribeInstall, installEvent, () => null);
  // null : vérification en cours, rien d'affiché pour éviter un éclair à l'écran.
  const [open, setOpen] = useState<boolean | null>(null);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (standalone() || seen(INSTALLED_KEY, "local") || seen(INSTALL_GATE_KEY, "session")) return setOpen(false);
      const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<Related[]> };
      try {
        const apps = (await nav.getInstalledRelatedApps?.()) ?? [];
        if (apps.length > 0) {
          markInstalled();
          if (!cancelled) setOpen(false);
          return;
        }
      } catch {
        // API absente ou refusée : on continue
      }
      if (!cancelled) setOpen(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Installée pendant la visite : l'écran se ferme.
  useEffect(() => {
    const done = () => setOpen(false);
    window.addEventListener("appinstalled", done);
    return () => window.removeEventListener("appinstalled", done);
  }, []);

  if (!open || SKIP.test(pathname)) return null;
  const ios = isIos();
  // Sur ordinateur, seulement si le navigateur sait installer (Chrome, Edge).
  if (!mobile() && !event) return null;

  const close = () => {
    try {
      sessionStorage.setItem(INSTALL_GATE_KEY, "true");
    } catch {
      // stockage indisponible : fermé pour cette page seulement
    }
    setOpen(false);
  };

  async function install() {
    const outcome = await promptInstall();
    if (outcome === "accepted") setOpen(false);
    else if (outcome === false) setHelp(true);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-gate-title"
      className="fixed inset-0 z-[80] flex flex-col overflow-y-auto bg-gradient-to-b from-[#0E7C4A] to-[#075a35] px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))] text-white print:hidden"
    >
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/pwa-icon/192" alt="" width={80} height={80} className="h-20 w-20 rounded-[1.4rem] shadow-[0_12px_40px_rgb(0_0_0/0.3)]" />
          <h1 id="install-gate-title" className="mt-4 font-[family-name:var(--font-poppins)] text-[1.75rem] font-extrabold">
            {t("Installez Zedeka")}
          </h1>
          <p className="mt-2 text-base text-emerald-50">{t("Vos repas et vos colis à Lomé, en un geste depuis l'écran d'accueil.")}</p>
          <ul className="mt-5 w-full space-y-2 text-left text-sm">
            {[t("Sans Play Store ni App Store"), t("S'ouvre en plein écran, comme une appli"), t("Garde vos dernières pages quand le réseau coupe")].map((line) => (
              <li key={line} className="flex items-center gap-3 rounded-xl bg-white/10 px-4 py-2.5">
                <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-xs font-bold text-[#0E7C4A]">
                  ✓
                </span>
                {line}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-6 space-y-2">
          {ios ? (
            <ol className="space-y-1.5 rounded-2xl bg-white p-4 text-sm text-stone-900">
              <li className="flex items-center gap-3">
                <Step n={1} />
                <span>
                  {t("Touchez")} <ShareIcon label={t("Partager")} /> {t("en bas de Safari")}
                </span>
              </li>
              <li className="flex items-center gap-3">
                <Step n={2} />
                <span>{t("Choisissez « Sur l'écran d'accueil »")}</span>
              </li>
              <li className="flex items-center gap-3">
                <Step n={3} />
                <span>{t("Touchez « Ajouter » : l'icône Zedeka apparaît")}</span>
              </li>
            </ol>
          ) : (
            <>
              <button
                type="button"
                onClick={install}
                className="min-h-12 w-full rounded-2xl bg-white px-4 py-3 text-base font-bold text-[#0E7C4A] shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {t("Installer Zedeka")}
              </button>
              {help && (
                <p role="status" className="rounded-2xl bg-white p-4 text-sm text-stone-900">
                  {t("Touchez ⋮ en haut à droite du navigateur, puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».")}
                </p>
              )}
            </>
          )}
          <button type="button" onClick={close} className="min-h-11 w-full rounded-2xl px-4 py-2 text-sm font-semibold text-emerald-50 underline underline-offset-4">
            {t("Continuer sur le web")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Step({ n }: { n: number }) {
  return <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#0E7C4A] text-xs font-bold text-white">{n}</span>;
}

// Icône « Partager » de Safari (carré et flèche vers le haut).
function ShareIcon({ label }: { label: string }) {
  return (
    <svg aria-label={label} viewBox="0 0 24 24" className="inline h-5 w-5 align-[-4px] text-[#007AFF]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}
