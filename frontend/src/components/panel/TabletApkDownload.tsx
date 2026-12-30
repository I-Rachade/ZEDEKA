"use client";

import { LATEST_APK, tabletApkUrl, type TabletApk } from "@/lib/appRelease";
import { useT } from "@/lib/i18n/client";
import { Icon } from "./icons";
import { buttonGhost } from "./ui";

// Téléchargement de l'appli Android de la tablette (borne ou avis), affiché dans la page du module : la page n'existe
// que si l'équipe a allumé le module. Le lien mène à la release GitHub : l'appli l'ouvre dans le navigateur du
// téléphone, qui télécharge l'APK. Au premier lancement, l'appli demande le lien créé juste au-dessus.
export default function TabletApkDownload({ app }: { app: TabletApk }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-stone-50 p-3">
      <p className="min-w-0 flex-1 text-sm text-stone-600">
        {app === "borne"
          ? t("Sur une tablette Android, installez l'appli Borne. Au premier lancement, collez le lien de la borne.")
          : t("Sur une tablette Android, installez l'appli Avis. Au premier lancement, collez le lien de la tablette d'avis.")}
      </p>
      <a href={tabletApkUrl(app)} target="_blank" rel="noreferrer" className={buttonGhost}>
        <Icon name="download" className="h-4 w-4" />
        {t(app === "borne" ? "Télécharger l'appli Borne ({version})" : "Télécharger l'appli Avis ({version})", { version: LATEST_APK.version })}
      </a>
    </div>
  );
}
