import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PrismaBetterSQLite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";

// Base SQLite en mémoire avec TOUTES les migrations (dossier migrations/), pour les tests où l'argent est en jeu :
// les déclencheurs et contraintes de la base comptent autant que le code (PORTEFEUILLE.md §5). Réservé aux tests.
const DIR = new URL("../../migrations/", import.meta.url);

export async function realDb(): Promise<PrismaClient> {
  const file = `file:memdb${randomUUID().replaceAll("-", "")}?mode=memory&cache=shared`;
  const prisma = new PrismaClient({ adapter: new PrismaBetterSQLite3({ url: file }) });
  for (const name of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(name, DIR), "utf8");
    for (const stmt of splitSql(sql)) await prisma.$executeRawUnsafe(stmt);
  }
  return prisma;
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
