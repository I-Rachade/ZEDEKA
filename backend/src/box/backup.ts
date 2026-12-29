import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";

// Sauvegarde de nuit du serveur local : copie cohérente de la base (API de sauvegarde de SQLite, sans arrêter le
// service) dans <données>/sauvegardes, puis sur la clé USB ou le disque choisi (backupDir) s'il est branché. On garde
// les `keep` dernières copies de chaque côté.

export const backupName = (now: Date) => `zedeka-${now.toISOString().slice(0, 10)}.db`;

export async function backupNow(db: Database, dataDir: string, opts: { backupDir?: string; keep: number }, now = new Date()) {
  const localDir = join(dataDir, "sauvegardes");
  mkdirSync(localDir, { recursive: true });
  const file = join(localDir, backupName(now));
  await db.backup(file);
  prune(localDir, opts.keep);
  let external: string | null = null;
  if (opts.backupDir) {
    try {
      if (!existsSync(opts.backupDir)) throw new Error("dossier absent (clé USB débranchée ?)");
      external = join(opts.backupDir, backupName(now));
      copyFileSync(file, external);
      prune(opts.backupDir, opts.keep);
    } catch (e) {
      console.error("Sauvegarde externe impossible (%s) : %s", opts.backupDir, (e as Error).message);
      external = null;
    }
  }
  return { file, external };
}

function prune(dir: string, keep: number) {
  const files = readdirSync(dir)
    .filter((f) => /^zedeka-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) rmSync(join(dir, f), { force: true });
}

// Vrai une fois par jour, à l'heure choisie (UTC = heure de Lomé), si la sauvegarde du jour n'existe pas encore.
export function backupDue(dataDir: string, hour: number, now = new Date()) {
  return now.getUTCHours() >= hour && !existsSync(join(dataDir, "sauvegardes", backupName(now)));
}
