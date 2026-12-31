// Constantes des APK, sans code du navigateur : lisibles par les pages du serveur (Découvrir) et par l'appli.

// Dernière version des APK Android (écrans de mise à jour validés le 28 décembre 2026, version 2.5.1 du 31 décembre). À changer à chaque nouvelle
// release (étiquette vX.Y.Z, action « Release ») : la page Découvrir l'affiche, et chaque appli plus ancienne propose
// la mise à jour. build = numéro de version Android de la release (1.2.3 donne 10203, voir .github/workflows/release.yml).
export const LATEST_APK = {
  version: "2.5.1",
  build: 20501,
  date: "31 déc. 2026",
  notes: [
    "Nouvelle appli Zedeka Équipe pour les livreurs salariés : courses, équipe, messages et appels au même endroit.",
    "Alertes téléphone verrouillé dans les applis Admin et Marchand.",
  ],
} as const;

// Avant la 2.0.0, les APK étaient signés d'une autre clé : Android refuse de les mettre à jour par-dessus. Il faut
// désinstaller l'ancienne appli, puis installer la nouvelle (et se reconnecter).
export const FIRST_SIGNED_BUILD = 20000;

export type ApkApp = "client" | "livreur" | "equipe" | "restaurant" | "marchand" | "admin";
export const APP_OF_PACKAGE: Record<string, ApkApp> = {
  "com.zedeka.client": "client",
  "com.zedeka.livreur": "livreur",
  "com.zedeka.equipe": "equipe",
  "com.zedeka.restaurant": "restaurant",
  "com.zedeka.marchand": "marchand",
  "com.zedeka.admin": "admin",
};
export const APP_NAME: Record<ApkApp, string> = {
  client: "Zedeka",
  livreur: "Zedeka Livreur",
  equipe: "Zedeka Équipe",
  restaurant: "Zedeka Restaurant",
  marchand: "Zedeka Marchand",
  admin: "Zedeka Admin",
};

// Téléchargement depuis la release GitHub (dépôt public) : une autre adresse que le site, donc l'appli l'ouvre dans le
// navigateur du téléphone, qui sait télécharger un APK (la vue de l'appli, elle, ne télécharge rien).
export const apkUrl = (app: ApkApp, version: string = LATEST_APK.version) =>
  `https://github.com/I-Rachade/ZEDEKA/releases/download/v${version}/zedeka-${app}-v${version}.apk`;

// Applis des tablettes posées dans le restaurant (construites à chaque release, comme les autres) : la borne de commande
// et la tablette d'avis. Proposées dans l'espace restaurant seulement quand l'équipe a allumé le module.
export type TabletApk = "borne" | "avis";
export const tabletApkUrl = (app: TabletApk, version: string = LATEST_APK.version) =>
  `https://github.com/I-Rachade/ZEDEKA/releases/download/v${version}/zedeka-${app}-v${version}.apk`;
