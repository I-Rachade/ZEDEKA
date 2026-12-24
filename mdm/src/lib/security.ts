/**
 * Règles de sécurité pures (sans base ni Worker), testées directement par `node --test tests/security.test.mjs`.
 * Aucun import : le fichier doit rester chargeable tel quel par Node (types effacés à la volée).
 */

/** Propriété d'un appareil : liste fermée (même contrainte CHECK que la table devices). */
export const OWNERSHIPS = ["entreprise", "personnel"] as const;
export type Ownership = (typeof OWNERSHIPS)[number];
export const isOwnership = (v: unknown): v is Ownership => typeof v === "string" && (OWNERSHIPS as readonly string[]).includes(v);

/**
 * L'effacement complet (remise à zéro d'usine) n'est permis que sur un appareil de l'entreprise.
 * Contrôlé côté serveur, en plus du refus par l'agent : un téléphone personnel ne garde que l'effacement des données
 * de l'entreprise.
 */
export const wipeFullAllowed = (ownership: unknown) => ownership === "entreprise";

/** Échappe %, _ et \ pour un `LIKE ? ESCAPE '\'` : une saisie ne peut plus servir de joker. */
export const escapeLike = (v: string) => v.replace(/[\\%_]/g, (ch) => `\\${ch}`);

/** Nom de paquet Android (ou bundle ID iOS) : segments séparés par des points, au moins deux. */
export const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

export type InstallParams = { identifier: string; name?: string; version?: string; source?: string;
  download_url?: string | null; sha256?: string | null };

/**
 * Paramètres d'une installation Android : un APK téléchargé n'est installé que si son empreinte SHA-256 est connue.
 * L'agent recalcule l'empreinte et vérifie le nom du paquet avant d'installer. Renvoie un message d'erreur, ou les
 * paramètres normalisés (empreinte en minuscules hexadécimales).
 */
export function checkInstallParams(p: Record<string, unknown>): { error: string } | { params: InstallParams } {
  const identifier = typeof p.identifier === "string" ? p.identifier.trim() : "";
  if (!PACKAGE_RE.test(identifier) || identifier.length > 200) return { error: "Identifiant d'application invalide" };
  const url = typeof p.download_url === "string" && p.download_url.trim() ? p.download_url.trim() : null;
  const sha = typeof p.sha256 === "string" && p.sha256.trim() ? p.sha256.trim().replace(/:/g, "").toLowerCase() : null;
  if (sha && !SHA256_RE.test(sha)) return { error: "Empreinte SHA-256 invalide (64 caractères hexadécimaux)" };
  if (url) {
    let u: URL;
    try { u = new URL(url); } catch { return { error: "URL de téléchargement invalide" }; }
    if (u.protocol !== "https:") return { error: "URL de téléchargement en https obligatoire" };
    if (!sha) return { error: "Empreinte SHA-256 de l'APK obligatoire avec une URL de téléchargement" };
  }
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : undefined);
  return { params: { identifier, name: str(p.name), version: str(p.version), source: str(p.source), download_url: url, sha256: sha } };
}
