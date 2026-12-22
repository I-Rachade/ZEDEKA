import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaBetterSQLite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import Database from "better-sqlite3";

// Base SQLite avec TOUTES les migrations (dossier migrations/), pour les tests où l'argent est en jeu :
// les déclencheurs et contraintes de la base comptent autant que le code (PORTEFEUILLE.md §5). Réservé aux tests.
// Les migrations sont jouées une seule fois par fichier de test ; chaque test reçoit une copie neuve de cette base.
// Rejouer les 120 migrations à chaque test dépassait le délai de 10 s sur la machine de build de Cloudflare.
const DIR = new URL("../../migrations/", import.meta.url);

let template: Buffer | undefined;
// Dossier privé (créé avec mkdtemp) pour les copies de la base de test.
let dir: string | undefined;

function migratedTemplate(): Buffer {
  if (template) return template;
  const db = new Database(":memory:");
  for (const name of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of splitSql(readFileSync(new URL(name, DIR), "utf8"))) db.exec(stmt);
  }
  const bytes = db.serialize();
  db.close();
  template = bytes;
  return bytes;
}

export async function realDb(): Promise<PrismaClient> {
  dir ??= mkdtempSync(join(tmpdir(), "zedeka-test-"));
  const path = join(dir, `${randomUUID()}.db`);
  writeFileSync(path, migratedTemplate());
  return new PrismaClient({ adapter: new PrismaBetterSQLite3({ url: `file:${path}` }) });
}

// Découpe un fichier de migration en instructions, sans couper le corps d'un déclencheur (BEGIN … END;).
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let current = "";
  let inTrigger = false;
  for (const raw of sql.split("\n")) {
    const line = raw.replace(/--.*$/, "");
    if (!line.trim()) continue;
    current += `${line}\n`;
    if (/^\s*CREATE\s+TRIGGER/i.test(line)) inTrigger = true;
    if (inTrigger ? /^\s*END;\s*$/i.test(line) : /;\s*$/.test(line)) {
      out.push(current.trim());
      current = "";
      inTrigger = false;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
