"use client";

import { useEffect, useState } from "react";
import { DialogBox } from "@/components/DialogBox";
import { useT } from "@/lib/i18n/client";
import { APP_NAME, apkUrl, deviceId, isOutdated, LATEST_APK, needsReinstall, readInstalled, type ApkApp, type Installed, type UpdateLevel, type VersionReport } from "@/lib/appVersion";

// Message « nouvelle version de l'appli » (écrans validés le 28 décembre 2026), pour les APK Android :
// - DISCRET (client par défaut) : petit bandeau ; fermé, il revient 3 jours plus tard ;
// - IMPORTANT (livreur, restaurant, marchand, équipe) : fenêtre à l'ouverture ; « Plus tard » la cache jusqu'à la
//   prochaine ouverture de l'appli ;
// - AUCUN : rien.
// Le niveau vient du serveur (page Versions des applis de l'admin) quand la personne est connectée : la version y est
// notée au passage. « Mettre à jour » montre les étapes : par-dessus pour une 2.x, ou désinstaller d'abord pour une
// 1.x (autre signature).

const DEFAULT_LEVEL: Record<ApkApp, UpdateLevel> = { client: "DISCRET", livreur: "IMPORTANT", equipe: "IMPORTANT", restaurant: "IMPORTANT", marchand: "IMPORTANT", admin: "IMPORTANT" };
const CLOSED_KEY = "zedeka-maj-fermee"; // bandeau fermé : "build:jusqu'à (ms)"
const LATER_KEY = "zedeka-maj-plus-tard"; // fenêtre remise à plus tard pendant cette ouverture de l'appli
const CLOSED_MS = 3 * 86_400_000;

const KEEP: Record<ApkApp, string> = {
  client: "Vos commandes et votre solde ne bougent pas.",
  livreur: "Vos courses et vos gains ne bougent pas.",
  equipe: "Vos courses et vos messages ne bougent pas.",
  restaurant: "Vos commandes et votre carte ne bougent pas.",
  marchand: "Vos colis et votre argent ne bougent pas.",
  admin: "Rien ne change dans le back-office.",
};

function bannerClosed(now = Date.now()) {
  try {
    const [build, until] = (window.localStorage.getItem(CLOSED_KEY) ?? "").split(":").map(Number);
    return build === LATEST_APK.build && until > now;
  } catch {
    return false;
  }
}
function laterThisLaunch() {
  try {
    return window.sessionStorage.getItem(LATER_KEY) === String(LATEST_APK.build);
  } catch {
    return false;
  }
}

type View = "banner" | "sheet" | "steps" | null;

export default function AppUpdate({ report }: { report: ((body: VersionReport) => Promise<{ level: UpdateLevel }>) | null }) {
  const [installed, setInstalled] = useState<Installed | null>(null);
  const [view, setView] = useState<View>(null);
  const [level, setLevel] = useState<UpdateLevel | null>(null);

  // Une fois par ouverture et par personne connectée : lire la version, la dire au serveur, apprendre le message.
  const loggedIn = report !== null;
  useEffect(() => {
    let live = true;
    (async () => {
      const i = await readInstalled();
      if (!live || !i) return;
      let lvl = DEFAULT_LEVEL[i.app];
      if (report) {
        try {
          lvl = (await report({ deviceId: deviceId(), version: i.version, build: i.build, platform: "android" })).level ?? lvl;
        } catch {
          // hors ligne ou session finie : message par défaut
        }
      }
      if (!live) return;
      setInstalled(i);
      setLevel(lvl);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une fois par connexion, pas à chaque rendu du parent
  }, [loggedIn]);

  useEffect(() => {
    if (!installed || !level || !isOutdated(installed) || level === "AUCUN") return setView(null);
    if (level === "DISCRET") return setView(bannerClosed() ? null : "banner");
    setView((v) => v ?? (laterThisLaunch() ? null : "sheet"));
  }, [installed, level]);

  if (!installed || !view) return null;
  if (view === "banner") return <Banner onUpdate={() => setView("steps")} onClose={() => {
    try {
      window.localStorage.setItem(CLOSED_KEY, `${LATEST_APK.build}:${Date.now() + CLOSED_MS}`);
    } catch {
      // stockage indisponible : le bandeau reviendra à la prochaine ouverture
    }
    setView(null);
  }} />;
  return (
    <UpdateSheet
      installed={installed}
      steps={view === "steps"}
      onSteps={() => setView("steps")}
      onBack={() => setView(level === "DISCRET" ? "banner" : "sheet")}
      onClose={() => {
        if (level === "IMPORTANT") {
          try {
            window.sessionStorage.setItem(LATER_KEY, String(LATEST_APK.build));
          } catch {
            // rien à garder
          }
        }
        setView(level === "DISCRET" ? "banner" : null);
      }}
    />
  );
}

function Banner({ onUpdate, onClose }: { onUpdate: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <div className="fixed inset-x-3 z-[60] flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 shadow-lg" style={{ top: "calc(env(safe-area-inset-top) + 8px)" }} role="status">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-white" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-emerald-950">{t("Nouvelle version de l'appli")}</p>
        <p className="text-xs text-emerald-900/80">{t(LATEST_APK.notes[0])}</p>
      </div>
      <button type="button" onClick={onUpdate} className="shrink-0 rounded-full bg-brand px-3.5 py-2 text-xs font-bold text-white">
        {t("Mettre à jour")}
      </button>
      <button type="button" onClick={onClose} aria-label={t("Fermer")} className="shrink-0 px-1 text-lg leading-none text-stone-500">
        ×
      </button>
    </div>
  );
}

function UpdateSheet({ installed, steps, onSteps, onBack, onClose }: { installed: Installed; steps: boolean; onSteps: () => void; onBack: () => void; onClose: () => void }) {
  const t = useT();
  const app = installed.app;
  const reinstall = needsReinstall(installed);
  const name = APP_NAME[app];
  const vars = { v: installed.version, n: LATEST_APK.version, app: name };
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 sm:items-center">
      <DialogBox onClose={onClose} aria-labelledby="maj-titre" className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white px-5 pt-5 shadow-2xl sm:rounded-3xl" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 20px)" }}>
        {!steps ? (
          <>
            <span className="inline-block rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800">{t("Mise à jour importante")}</span>
            <h2 id="maj-titre" className="mt-2.5 text-xl font-bold text-stone-900">{t("Mettez à jour {app}", vars)}</h2>
            <p className="mt-1.5 text-sm text-stone-600">{t("Vous avez la version {v}. La version {n} est prête.", vars)}</p>
            {app === "admin" && <p className="mt-1 text-sm text-stone-600">{t("Ce fichier n'est pas sur la page Découvrir.")}</p>}
            <div className="mt-3 rounded-xl bg-stone-50 px-3 py-2.5 text-sm text-stone-700">
              <p className="font-semibold">{t("Ce qui change")}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {LATEST_APK.notes.map((n) => (
                  <li key={n}>{t(n)}</li>
                ))}
              </ul>
            </div>
            <button type="button" onClick={onSteps} className="mt-4 block w-full rounded-full bg-brand py-3.5 text-center text-[15px] font-bold text-white">
              {t("Mettre à jour maintenant")}
            </button>
            <button type="button" onClick={onClose} className="block w-full pt-3 text-center text-sm font-semibold text-brand">
              {t("Plus tard")}
            </button>
            <p className="mt-1 text-center text-xs text-stone-500">{t("« Plus tard » : la fenêtre revient à la prochaine ouverture.")}</p>
          </>
        ) : (
          <>
            {reinstall && <span className="inline-block rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-800">{t("Version trop ancienne")}</span>}
            <h2 id="maj-titre" className={`${reinstall ? "mt-2.5" : ""} text-xl font-bold text-stone-900`}>{t("Installer la version {n}", vars)}</h2>
            <p className="mt-1.5 text-sm text-stone-600">
              {reinstall ? t("Votre appli ({v}) ne peut pas être mise à jour directement. Il faut la remplacer.", vars) : `${t("Vous restez connecté.")} ${t(KEEP[app])}`}
            </p>
            <ol className="mt-1">
              {reinstall ? (
                <>
                  <Step n={1} title={t("Télécharger la {n}", vars)} text={t("Attendez la fin du téléchargement.")} />
                  <Step n={2} red title={t("Désinstaller l'ancienne")} text={t("Appui long sur l'icône {app}, puis « Désinstaller ».", vars)} />
                  <Step n={3} title={t("Installer la nouvelle")} text={t("Ouvrez le fichier téléchargé.")} />
                  <Step n={4} title={t("Se reconnecter")} text={`${t("Comme d'habitude.")} ${t(KEEP[app])}`} />
                </>
              ) : (
                <>
                  <Step n={1} title={t("Télécharger")} text={t("Le téléphone ouvre le navigateur et télécharge le fichier.")} />
                  <Step n={2} title={t("Ouvrir le fichier")} text={t("Touchez la notification « Téléchargement terminé ».")} />
                  <Step n={3} title={t("Installer")} text={t("Si Android demande, autorisez « Installer des applis inconnues ».")} />
                </>
              )}
            </ol>
            <a href={apkUrl(app)} className="mt-4 block w-full rounded-full bg-brand py-3.5 text-center text-[15px] font-bold text-white">
              {t("Télécharger la {n}", vars)}
            </a>
            <button type="button" onClick={onBack} className="block w-full pt-3 text-center text-sm font-semibold text-brand">
              {t("Retour")}
            </button>
          </>
        )}
      </DialogBox>
    </div>
  );
}

function Step({ n, title, text, red }: { n: number; title: string; text: string; red?: boolean }) {
  return (
    <li className="mt-3.5 flex gap-3 text-sm leading-snug text-stone-800">
      <span className={`grid size-[26px] shrink-0 place-items-center rounded-full text-[13px] font-bold text-white ${red ? "bg-red-700" : "bg-brand"}`}>{n}</span>
      <div>
        <p className="font-bold">{title}</p>
        <p className="text-stone-500">{text}</p>
      </div>
    </li>
  );
}
