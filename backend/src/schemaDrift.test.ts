import { readdirSync, readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { splitSql } from "./testing/realDb";

// Garde-fou contre l'écart entre schema.prisma et la base réelle (construite par les migrations SQL) : chaque
// @@index / @@unique du schéma doit exister en base sous le nom donné par Prisma, et les @default de Settings
// doivent être ceux des colonnes (revue du 24 décembre 2026 : index de 0071 absent du schéma, défauts divergents).
const MIGRATIONS = new URL("../migrations/", import.meta.url);
const SCHEMA = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");

function migratedDb() {
  const db = new Database(":memory:");
  for (const name of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of splitSql(readFileSync(new URL(name, MIGRATIONS), "utf8"))) db.exec(stmt);
  }
  return db;
}

function models(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of SCHEMA.matchAll(/^model (\w+) \{\n([\s\S]*?)\n\}/gm)) out.set(m[1], m[2]);
  return out;
}

describe("schema.prisma aligné sur les migrations", () => {
  const db = migratedDb();
  const indexes = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]).map((r) => r.name),
  );

  it("chaque @@index et @@unique du schéma existe en base", () => {
    const missing: string[] = [];
    for (const [model, body] of models()) {
      for (const m of body.matchAll(/^\s*@@(index|unique)\(\[([^\]]+)\]/gm)) {
        const cols = m[2].split(",").map((c) => c.trim().replace(/\(.*$/, ""));
        const name = `${model}_${cols.join("_")}_${m[1] === "index" ? "idx" : "key"}`;
        if (!indexes.has(name)) missing.push(name);
      }
    }
    expect(missing).toEqual([]);
  });

  it("chaque index créé par les migrations est déclaré dans le schéma", () => {
    const declared = new Set<string>();
    for (const [model, body] of models()) {
      for (const m of body.matchAll(/^\s*@@(index|unique)\(\[([^\]]+)\]/gm)) {
        const cols = m[2].split(",").map((c) => c.trim().replace(/\(.*$/, ""));
        declared.add(`${model}_${cols.join("_")}_${m[1] === "index" ? "idx" : "key"}`);
      }
      for (const m of body.matchAll(/^\s*(\w+)\s+\S+.*@unique\b/gm)) declared.add(`${model}_${m[1]}_key`);
    }
    // Index partiels (WHERE ...) : Prisma ne sait pas les décrire, ils vivent seulement dans les migrations.
    const partial = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql LIKE '% WHERE %'").all() as { name: string }[]).map((r) => r.name),
    );
    const undeclared = [...indexes].filter(
      (n) => !n.startsWith("sqlite_") && /_(idx|key)$/.test(n) && !declared.has(n) && !partial.has(n),
    );
    expect(undeclared).toEqual([]);
  });

  it("les @default de Settings sont ceux des colonnes en base", () => {
    const columns = new Map(
      (db.prepare("SELECT name, dflt_value FROM pragma_table_info('Settings')").all() as { name: string; dflt_value: string | null }[]).map(
        (c) => [c.name, c.dflt_value],
      ),
    );
    const diffs: string[] = [];
    for (const m of (models().get("Settings") ?? "").matchAll(/^\s*(\w+)\s+(Int|String|Boolean|Float)\s+@default\(([^)]*)\)/gm)) {
      const [, field, type, raw] = m;
      if (field === "id") continue;
      const prisma = raw.replace(/^"(.*)"$/, "$1");
      let sql = (columns.get(field) ?? "<absente>").replace(/^'(.*)'$/, "$1");
      if (type === "Boolean") sql = sql === "1" ? "true" : sql === "0" ? "false" : sql;
      if (sql !== prisma) diffs.push(`${field} : schéma ${prisma}, base ${sql}`);
    }
    expect(diffs).toEqual([]);
  });
});
