import { readdirSync, readFileSync } from "node:fs";
import type Database from "better-sqlite3";
import { splitSql } from "../testing/realDb.js";

// Migrations du serveur local : les mêmes fichiers SQL que la base D1 du cloud (dossier migrations/), appliqués au
// démarrage s'ils manquent. Le serveur local et le cloud ont donc toujours le même schéma, et la synchronisation
// refuse un lot si les deux n'ont pas la même dernière migration (PushRequest.schemaVersion).
export function applyMigrations(db: Database, dir: URL): string {
  db.exec("CREATE TABLE IF NOT EXISTS box_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set((db.prepare("SELECT name FROM box_migrations").all() as { name: string }[]).map((r) => r.name));
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const name of files) {
    if (done.has(name)) continue;
    const run = db.transaction(() => {
      for (const stmt of splitSql(readFileSync(new URL(name, dir), "utf8"))) db.exec(stmt);
      db.prepare("INSERT INTO box_migrations (name, applied_at) VALUES (?, ?)").run(name, new Date().toISOString());
    });
    run();
  }
  return files.at(-1) ?? "";
}
