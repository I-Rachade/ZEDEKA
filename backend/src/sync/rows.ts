// Lignes brutes échangées entre le serveur local et le cloud : valeurs SQLite telles quelles (texte, nombre, null),
// écrites avec INSERT … ON CONFLICT DO UPDATE. Jamais INSERT OR REPLACE : un remplacement supprime d'abord la ligne et
// effacerait en cascade ses enfants (plats d'une carte, articles d'une commande).

export type Row = Record<string, unknown>;

// Valeur prête pour SQLite et pour le JSON : dates en texte ISO, vrai/faux en 1/0, objets (champs JSON) en texte.
export function sqlValue(v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number" || typeof v === "string") return v;
  return JSON.stringify(v);
}

// Noms de colonnes seulement : une ligne reçue d'un serveur local ne peut pas glisser « __proto__ » ou autre clé.
const COLUMN_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export function normalizeRow(row: Row): Row {
  const out: Row = Object.create(null) as Row;
  for (const [k, v] of Object.entries(row)) {
    if (!COLUMN_NAME.test(k) || k === "constructor" || k === "prototype") continue;
    out[k] = sqlValue(v);
  }
  return out;
}

// Colonnes de la ligne que la table du destinataire connaît (le serveur local et le cloud peuvent avoir une migration
// d'écart pendant une mise à jour).
export function upsertStatement(model: string, row: Row, columns: ReadonlySet<string>, keepOnUpdate: readonly string[] = []) {
  const cols = Object.keys(row).filter((c) => columns.has(c));
  if (!cols.includes("id")) throw new Error(`Ligne ${model} sans id`);
  const keep = new Set(["id", ...keepOnUpdate]);
  const updates = cols.filter((c) => !keep.has(c)).map((c) => `"${c}" = excluded."${c}"`);
  const sql =
    `INSERT INTO "${model}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) ` +
    (updates.length ? `ON CONFLICT("id") DO UPDATE SET ${updates.join(", ")}` : `ON CONFLICT("id") DO NOTHING`);
  return { sql, params: cols.map((c) => sqlValue(row[c])) };
}

export const selectByIds = (model: string, n: number) => `SELECT * FROM "${model}" WHERE "id" IN (${Array.from({ length: n }, () => "?").join(", ")})`;

// Découpe une liste (les requêtes SQLite acceptent au plus 100 paramètres liés sur D1).
export function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
