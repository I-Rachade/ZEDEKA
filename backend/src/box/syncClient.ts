import Database from "better-sqlite3";
import { mergeOrderRow } from "../sync/merge.js";
import { normalizeRow, upsertStatement, type Row } from "../sync/rows.js";
import { effectOf } from "../sync/effects.js";
import { applyRank, DELTA_FIELDS, modelOf, modelsFor, type OwnerKind } from "../sync/scope.js";
import { journalTriggers } from "../sync/triggers.js";

// Synchronisation du serveur local avec le cloud (serveur-local/README.md, « Synchronisation »).
// - Chaque changement local des tables synchronisées est noté dans box_outbox (déclencheurs SQLite).
// - Dès qu'Internet répond : envoi du journal (push), puis réception des changements du cloud (pull).
// - Les changements reçus sont appliqués dans une transaction ; les lignes qu'ils ajoutent au journal (écho) sont
//   retirées dans la même transaction, pour ne pas les renvoyer au cloud.
// - Une ligne modifiée ici et pas encore envoyée n'est pas écrasée par le cloud (elle part au prochain envoi, et le
//   cloud tranche) ; une commande est fusionnée (mergeOrderRow) : elle ne recule jamais.
// Le serveur local continue de marcher sans Internet : la synchronisation reprend toute seule au retour du réseau.

export const OUTBOX_READ = 500;
export const PUSH_LIMIT = 100;

export type SyncStatus = {
  paired: boolean;
  revoked: boolean;
  boxId: string | null;
  owner: Owner | null;
  cloudUrl: string;
  online: boolean;
  snapshotDone: boolean;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastError: string | null;
  pending: number;
};

type Fetch = typeof fetch;
type Opts = { dbPath: string; cloudUrl: string; version: string; schemaVersion: string; fetch?: Fetch; now?: () => Date; onApplied?: (owner: Owner) => void };
export type Owner = { kind: OwnerKind; id: string; name: string; slug: string | null };
type OutboxRow = { id: number; model: string; rowId: string; op: string; at: string };

// Erreur à montrer telle quelle sur l'écran du serveur local (message du cloud ou du serveur), sans détail technique.
export class SyncError extends Error {
  readonly userMessage: string;
  constructor(message: string) {
    super(message);
    this.userMessage = message;
  }
}

export function prepareSyncTables(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS box_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, model TEXT NOT NULL, rowId TEXT NOT NULL, op TEXT NOT NULL, at TEXT NOT NULL)`);
  db.exec(`CREATE INDEX IF NOT EXISTS box_outbox_row ON box_outbox (model, rowId)`);
  db.exec(`CREATE TABLE IF NOT EXISTS box_sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  // Déclencheurs recréés à chaque démarrage : une nouvelle version peut synchroniser d'autres tables, et une migration
  // qui reconstruit une table efface ses déclencheurs.
  const old = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'box_outbox_%'`).all() as { name: string }[];
  for (const t of old) db.exec(`DROP TRIGGER IF EXISTS "${t.name}"`);
  for (const sql of journalTriggers("box_outbox")) db.exec(sql);
}

export function createSyncClient(opts: Opts) {
  // Adresse du cloud lue dans la configuration : seulement http(s), et toutes les requêtes partent de cette base.
  const cloudBase = new URL(opts.cloudUrl);
  if (cloudBase.protocol !== "https:" && cloudBase.protocol !== "http:") throw new Error("Adresse du cloud invalide");
  const db = new Database(opts.dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  // Lignes reçues dans n'importe quel ordre (une commande en ligne peut citer un client absent du serveur local).
  db.pragma("foreign_keys = OFF");
  prepareSyncTables(db);
  const doFetch: Fetch = opts.fetch ?? fetch;
  const now = opts.now ?? (() => new Date());

  const get = (key: string) => (db.prepare(`SELECT value FROM box_sync_state WHERE key = ?`).all(key) as { value: string }[])[0]?.value ?? null;
  const set = (key: string, value: string | null) => {
    if (value === null) db.prepare(`DELETE FROM box_sync_state WHERE key = ?`).run(key);
    else db.prepare(`INSERT INTO box_sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  };
  const columns = new Map<string, Set<string>>();
  const columnsOf = (model: string) => {
    let c = columns.get(model);
    if (!c) columns.set(model, (c = new Set((db.prepare(`PRAGMA table_info("${model}")`).all() as { name: string }[]).map((r) => r.name))));
    return c;
  };
  const readRow = (model: string, id: string) => (db.prepare(`SELECT * FROM "${model}" WHERE "id" = ?`).all(id) as Row[])[0] ?? null;
  const pendingCount = () => Number((db.prepare(`SELECT COUNT(*) AS n FROM box_outbox`).all() as { n: number }[])[0]?.n ?? 0);
  let online = false;
  let lastError: string | null = null;
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const owner = () => {
    const r = get("owner");
    return r ? (JSON.parse(r) as Owner) : null;
  };

  async function call(path: string, init: { method?: string; body?: unknown } = {}) {
    const token = get("token");
    const res = await doFetch(new URL(path, cloudBase.origin), {
      method: init.method ?? "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(30_000),
    });
    online = true;
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401 && token) {
      // Retiré par l'équipe (serveur perdu, remplacé) : plus d'envoi ; un nouveau code permet de l'appairer à nouveau.
      set("token", null);
      set("revoked", "1");
      throw new SyncError("Serveur local retiré par l'équipe Zedeka");
    }
    if (!res.ok) throw new SyncError(typeof json.error === "string" ? json.error.slice(0, 200) : `Erreur ${res.status}`);
    return json;
  }

  // Écrit une ligne reçue du cloud (ou une suppression), avec les colonnes que la table locale connaît.
  // Premier téléchargement (snapshot) : la ligne du cloud telle quelle. Sinon, les quantités suivies par mouvements
  // (DELTA_FIELDS) ne sont pas écrasées, et un mouvement nouveau joue son effet (effectOf).
  function write(model: string, rowId: string, row: Row | null, snapshot = false) {
    if (!row) {
      db.prepare(`DELETE FROM "${model}" WHERE "id" = ?`).run(rowId);
      return;
    }
    const effect = snapshot ? null : effectOf(model, row);
    const isNew = effect ? !readRow(model, rowId) : false;
    const { sql, params } = upsertStatement(model, row, columnsOf(model), snapshot ? [] : (DELTA_FIELDS[model] ?? []));
    try {
      db.prepare(sql).run(...params);
    } catch (e) {
      // Ligne locale qui porte la même valeur unique sous un autre id (ex. les zones créées par une migration, avec un
      // id tiré au hasard sur chaque base) : la version du cloud la remplace.
      const m = e instanceof Error ? /UNIQUE constraint failed: (.+)$/m.exec(e.message) : null;
      const cols = m ? m[1].split(",").map((c) => c.trim().split(".")[1]).filter(Boolean) : [];
      if (!cols.length || !cols.every((c) => c in row)) throw e;
      if (model === "PosSale" && cols.includes("number")) {
        // Ticket fait ici avec le même numéro qu'une vente faite en ligne : le nôtre prend le numéro suivant et repart
        // au cloud (il n'est jamais effacé).
        const mine = db.prepare(`SELECT "id" FROM "PosSale" WHERE "merchantId" = ? AND "number" = ? AND "id" <> ?`).all(row.merchantId as never, row.number as never, rowId) as { id: string }[];
        for (const r of mine) {
          db.prepare(`UPDATE "PosSale" SET "number" = (SELECT COALESCE(MAX("number"), 0) + 1 FROM "PosSale" WHERE "merchantId" = ?) WHERE "id" = ?`).run(row.merchantId as never, r.id);
          rejournal.push({ model, rowId: r.id });
        }
      } else db.prepare(`DELETE FROM "${model}" WHERE ${cols.map((c) => `"${c}" = ?`).join(" AND ")} AND "id" <> ?`).run(...cols.map((c) => row[c] as never), rowId);
      db.prepare(sql).run(...params);
    }
    if (effect && isNew) db.prepare(effect.sql).run(...(effect.params as never[]));
  }

  // Applique des lignes du cloud sans les renvoyer : les entrées que nos écritures ajoutent au journal sont retirées.
  // IMMEDIATE : le verrou d'écriture est pris dès le début, aucune écriture de la caisse ne se glisse entre la lecture
  // du dernier numéro du journal et le nettoyage de l'écho.
  // Lignes locales changées pendant l'application (ticket renuméroté) : elles, au contraire, partent au cloud.
  let rejournal: { model: string; rowId: string }[] = [];
  function applyQuietly(fn: () => void) {
    db.transaction(() => {
      const before = Number((db.prepare(`SELECT COALESCE(MAX(id), 0) AS id FROM box_outbox`).all() as { id: number }[])[0]?.id ?? 0);
      rejournal = [];
      fn();
      db.prepare(`DELETE FROM box_outbox WHERE id > ?`).run(before);
      for (const r of rejournal) db.prepare(`INSERT INTO box_outbox (model, rowId, op, at) VALUES (?, ?, 'UPSERT', ?)`).run(r.model, r.rowId, now().toISOString());
      rejournal = [];
    }).immediate();
  }

  async function pair(code: string, name?: string) {
    if (get("token")) throw new SyncError("Ce serveur local est déjà relié à un commerce");
    const out = await call("/api/sync/pair", { method: "POST", body: { code, name, version: opts.version, schemaVersion: opts.schemaVersion } });
    set("token", String(out.token));
    set("boxId", String(out.boxId));
    set("owner", JSON.stringify(out.owner));
    set("revoked", null);
    set("snapshotDone", null);
    set("cursor", "0");
    // Tout viendra du cloud : ce qui a été noté avant l'appairage n'est pas à envoyer.
    db.exec(`DELETE FROM box_outbox`);
    lastError = null;
    void syncOnce();
    return status();
  }

  async function snapshot() {
    const start = await call("/api/sync/snapshot/start");
    for (const model of modelsFor(owner()?.kind ?? "restaurant").map((m) => m.model)) {
      let after = "";
      for (;;) {
        const page = await call(`/api/sync/snapshot?model=${encodeURIComponent(model)}&after=${encodeURIComponent(after)}`);
        const rows = (page.rows as Row[]) ?? [];
        applyQuietly(() => {
          for (const r of rows) write(model, String(r.id), r, true);
        });
        if (!page.next) break;
        after = String(page.next);
      }
    }
    set("cursor", String(start.cursor ?? 0));
    set("snapshotDone", "1");
    const o = owner();
    if (o) opts.onApplied?.(o);
  }

  async function push(): Promise<boolean> {
    const entries = db.prepare(`SELECT id, model, rowId, op, at FROM box_outbox ORDER BY id LIMIT ${OUTBOX_READ}`).all() as OutboxRow[];
    if (!entries.length) return false;
    const last = new Map<string, OutboxRow>();
    for (const e of entries) last.set(`${e.model}\u0000${e.rowId}`, e);
    const batch = [...last.values()].sort((a, b) => applyRank(a.model) - applyRank(b.model) || a.id - b.id).slice(0, PUSH_LIMIT);
    const boxId = get("boxId") ?? "box";
    const changes = batch.map((e) => {
      const row = modelOf(e.model) ? readRow(e.model, e.rowId) : null;
      return { id: `${boxId}:${e.id}`, model: e.model, rowId: e.rowId, op: row ? "UPSERT" : "DELETE", at: new Date(e.at).toISOString(), ...(row ? { data: normalizeRow(row) } : {}) };
    });
    const out = await call("/api/sync/push", { method: "POST", body: { sentAt: now().toISOString(), pending: pendingCount(), version: opts.version, schemaVersion: opts.schemaVersion, changes } });
    const rejected = (out.rejected as { model: string; rowId: string; row: Row | null }[]) ?? [];
    applyQuietly(() => {
      for (const e of batch) db.prepare(`DELETE FROM box_outbox WHERE model = ? AND rowId = ? AND id <= ?`).run(e.model, e.rowId, e.id);
      // Refusé (le cloud a plus récent, ou la ligne n'est pas modifiable ici) : on reprend la version du cloud.
      for (const r of rejected) if (modelOf(r.model) && !hasPending(r.model, r.rowId)) write(r.model, r.rowId, r.row);
    });
    set("lastPushAt", now().toISOString());
    return entries.length === OUTBOX_READ || last.size > PUSH_LIMIT;
  }

  const hasPending = (model: string, rowId: string) => (db.prepare(`SELECT 1 FROM box_outbox WHERE model = ? AND rowId = ? LIMIT 1`).all(model, rowId) as unknown[]).length > 0;

  async function pull(): Promise<boolean> {
    const out = await call(`/api/sync/pull?since=${encodeURIComponent(get("cursor") ?? "0")}`);
    if (out.resnapshot) {
      set("snapshotDone", null);
      return false;
    }
    const changes = (out.changes as { model: string; rowId: string; op: string; data?: Row }[]) ?? [];
    applyQuietly(() => {
      for (const c of changes) {
        if (!modelOf(c.model)) continue;
        const incoming = c.op === "UPSERT" && c.data ? c.data : null;
        if (hasPending(c.model, c.rowId)) {
          // Modifiée ici et pas encore envoyée : le prochain envoi la portera, le cloud tranchera. Une commande est
          // fusionnée tout de suite, pour qu'un encaissement ou une étape faite en ligne apparaisse en salle.
          const local = c.model === "Order" && incoming ? readRow("Order", c.rowId) : null;
          if (local && incoming) write("Order", c.rowId, mergeOrderRow(incoming, normalizeRow(local), true).row);
          continue;
        }
        write(c.model, c.rowId, incoming);
      }
      db.prepare(`INSERT INTO box_sync_state (key, value) VALUES ('cursor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(out.cursor ?? get("cursor") ?? "0"));
    });
    set("lastPullAt", now().toISOString());
    const o = owner();
    if (changes.length && o) opts.onApplied?.(o);
    return !!out.more;
  }

  async function run() {
    if (!get("token")) return;
    try {
      // Envoi d'abord : au rechargement complet (après une longue coupure), le cloud a déjà les ventes faites ici.
      if (get("snapshotDone")) for (let i = 0; i < 20 && (await push()); i++);
      if (!get("snapshotDone")) await snapshot();
      for (let i = 0; i < 20 && (await pull()); i++);
      if (!get("snapshotDone")) {
        for (let i = 0; i < 20 && (await push()); i++);
        await snapshot();
      }
      lastError = null;
    } catch (e) {
      // Pas de réseau : normal pour un serveur local, on réessaie au prochain tour sans bruit.
      const offline = e instanceof TypeError || (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"));
      if (offline) online = false;
      else if (!(e instanceof SyncError)) console.error("synchro", e);
      // Message montré sur l'écran du serveur local : jamais le détail technique de l'erreur.
      lastError = e instanceof SyncError ? e.userMessage : offline ? "Pas de connexion à Internet" : "Erreur de synchronisation, nouvel essai bientôt";
    }
  }

  // Un seul tour à la fois : un tour lent (premier téléchargement) n'en lance pas un deuxième par-dessus.
  function syncOnce(): Promise<void> {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  }

  function status(): SyncStatus {
    return {
      paired: !!get("token"),
      revoked: get("revoked") === "1",
      boxId: get("boxId"),
      owner: owner(),
      cloudUrl: opts.cloudUrl,
      online,
      snapshotDone: get("snapshotDone") === "1",
      lastPushAt: get("lastPushAt"),
      lastPullAt: get("lastPullAt"),
      lastError,
      pending: pendingCount(),
    };
  }

  return {
    pair,
    syncOnce,
    status,
    start(seconds: number) {
      timer ??= setInterval(() => void syncOnce(), seconds * 1000);
      void syncOnce();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    close() {
      this.stop();
      db.close();
    },
  };
}

export type SyncClient = ReturnType<typeof createSyncClient>;
