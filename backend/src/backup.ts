// Sauvegarde de la base D1 (audit du 31 déc. 2026 : aucun export régulier n'existait).
// Chaque dimanche, le cron écrit toute la base en SQL dans le stockage R2 (dossier « sauvegardes/ ») et garde les
// 8 dernières. Le fichier se rejoue dans une base NEUVE (DEPLOIEMENT.md, « Restaurer une sauvegarde ») ; rien ici
// n'écrit dans la base en ligne. Les fichiers contiennent des données personnelles : l'application ne sert jamais
// ce dossier (aucune route ne lit une clé « sauvegardes/ »), et ils sont effacés après 8 semaines.

export const BACKUP_PREFIX = "sauvegardes/";
export const BACKUPS_KEPT = 8;
const PAGE = 500;

// Lit des lignes : env.DB.prepare(sql).bind(...).all() dans le Worker, better-sqlite3 dans les tests.
export type SqlReader = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

// Sous-ensemble de R2Bucket utilisé ici.
export type BackupBucket = {
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string | string[]): Promise<unknown>;
};

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

const hex = (bytes: ArrayLike<number>) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

// Valeur SQLite écrite en SQL. D1 rend un BLOB en tableau d'octets ou en ArrayBuffer selon la version.
export function sqlValue(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "string") return `'${v.replace(/'/g, "''")}'`;
  if (v instanceof ArrayBuffer) return `X'${hex(new Uint8Array(v))}'`;
  if (ArrayBuffer.isView(v)) return `X'${hex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}'`;
  if (Array.isArray(v) && v.every((b) => typeof b === "number")) return `X'${hex(v)}'`;
  throw new Error(`Valeur impossible à sauvegarder : ${typeof v}`);
}

type SchemaRow = { type: string; name: string; sql: string | null };

// Tables internes de SQLite et de Cloudflare : recréées par la base elle-même.
const internal = (name: string) => name.startsWith("sqlite_") || name.startsWith("_cf_");

// Toute la base en SQL : tables, puis lignes, puis index, déclencheurs et vues (après les lignes, pour que les
// déclencheurs ne rejouent rien pendant la restauration).
export async function dumpDatabase(read: SqlReader): Promise<{ sql: string; tables: number; rows: number }> {
  const schema = (await read("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name")) as SchemaRow[];
  const tables = schema.filter((s) => s.type === "table" && !internal(s.name));
  const after = schema.filter((s) => s.type !== "table" && !internal(s.name));
  const out: string[] = ["PRAGMA foreign_keys=OFF;\n"];
  for (const t of tables) out.push(`${t.sql};\n`);
  let rows = 0;
  for (const t of tables) {
    let last: unknown = null;
    for (;;) {
      const page = await read(
        `SELECT rowid AS "__rowid", * FROM ${ident(t.name)}${last === null ? "" : ' WHERE rowid > ?'} ORDER BY rowid LIMIT ${PAGE}`,
        last === null ? [] : [last],
      );
      for (const row of page) {
        const { __rowid, ...cols } = row;
        last = __rowid;
        const names = Object.keys(cols);
        out.push(`INSERT INTO ${ident(t.name)} (${names.map(ident).join(",")}) VALUES (${names.map((n) => sqlValue(cols[n])).join(",")});\n`);
        rows++;
      }
      if (page.length < PAGE) break;
    }
  }
  for (const s of after) out.push(`${s.sql};\n`);
  return { sql: out.join(""), tables: tables.length, rows };
}

// Nom impossible à deviner (suffixe aléatoire) : même si le stockage était un jour ouvert au public par erreur, une
// copie ne pourrait pas être trouvée. La date en tête garde l'ordre alphabétique = l'ordre des sauvegardes.
export const backupKey = (now: Date, random = crypto.randomUUID()) => `${BACKUP_PREFIX}zedeka-${now.toISOString().slice(0, 10)}-${random}.sql`;

// Écrit la sauvegarde du jour, puis efface les plus anciennes au-delà de BACKUPS_KEPT.
export async function backupDatabase(read: SqlReader, bucket: BackupBucket, now = new Date()) {
  const { sql, tables, rows } = await dumpDatabase(read);
  const key = backupKey(now);
  await bucket.put(key, sql, {
    httpMetadata: { contentType: "application/sql" },
    customMetadata: { tables: String(tables), rows: String(rows) },
  });
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: BACKUP_PREFIX, cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const old = keys.sort().slice(0, Math.max(0, keys.length - BACKUPS_KEPT));
  if (old.length) await bucket.delete(old);
  return { key, tables, rows, bytes: sql.length, deleted: old.length };
}

// Le dimanche à 2 h 40 (heure de Lomé, UTC), heure creuse.
export const isBackupTime = (at: Date) => at.getUTCDay() === 0 && at.getUTCHours() === 2 && at.getUTCMinutes() === 40;
