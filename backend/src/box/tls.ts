import { X509Certificate } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "selfsigned";

// Connexion sécurisée (https) du serveur local, 30 décembre 2026 : sans elle, le navigateur et l'appli refusent le
// micro (appels et talkie de l'équipe) sur une adresse http du réseau du restaurant. Le serveur crée une fois son propre
// certificat (gardé dans son dossier de données, 10 ans) ; l'appli Zedeka Restaurant l'accepte quand son empreinte est
// celle que donne /api/box/info (mobile/restaurant, MainActivity). Le port https est celui du serveur + 363 (8443).

export const HTTPS_OFFSET = 363;
export type BoxTls = { key: string; cert: string; sha256: string };

// Empreinte SHA-256 du certificat (DER), en hexadécimal minuscule sans séparateur.
export const certSha256 = (pem: string) => new X509Certificate(pem).fingerprint256.replace(/:/g, "").toLowerCase();

export async function loadOrCreateTls(dataDir: string, addresses: string[], now = new Date()): Promise<BoxTls> {
  const keyPath = join(dataDir, "https-cle.pem");
  const certPath = join(dataDir, "https-certificat.pem");
  // Lecture directe (pas de test d'existence avant) : évite qu'un fichier change entre le test et la lecture.
  const saved = readPair(keyPath, certPath);
  if (saved) return saved;
  const notAfterDate = new Date(now);
  notAfterDate.setFullYear(notAfterDate.getFullYear() + 10);
  const pems = await generate([{ name: "commonName", value: "Zedeka serveur local" }], {
    keyType: "ec",
    curve: "P-256",
    algorithm: "sha256",
    notBeforeDate: new Date(now.getTime() - 24 * 3600_000),
    notAfterDate,
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, { type: 2, value: "zedeka.local" }, { type: 7, ip: "127.0.0.1" }, ...addresses.map((ip) => ({ type: 7 as const, ip }))] },
    ],
  });
  // « wx » : n'écrase jamais un fichier déjà là (deux démarrages en même temps) ; sinon on relit celui qui existe.
  try {
    writeFileSync(keyPath, pems.private, { mode: 0o600, flag: "wx" });
    writeFileSync(certPath, pems.cert, { flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    const other = readPair(keyPath, certPath);
    if (other) return other;
    throw e;
  }
  return { key: pems.private, cert: pems.cert, sha256: certSha256(pems.cert) };
}

function readPair(keyPath: string, certPath: string): BoxTls | null {
  try {
    const key = readFileSync(keyPath, "utf8");
    const cert = readFileSync(certPath, "utf8");
    return { key, cert, sha256: certSha256(cert) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
