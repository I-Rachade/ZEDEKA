import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { BACKUP_PREFIX, BACKUPS_KEPT, type BackupBucket, backupDatabase, backupKey, dumpDatabase, isBackupTime, sqlValue } from "./backup.js";

const reader = (db: Database.Database) => async (sql: string, params: unknown[] = []) => db.prepare(sql).all(...params) as Record<string, unknown>[];

function fakeBucket(existing: string[] = []) {
  const objects = new Map<string, string>(existing.map((k) => [k, ""]));
  const bucket: BackupBucket = {
    put: async (key, value) => void objects.set(key, value),
    list: async ({ prefix }) => ({ objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys) => void [keys].flat().forEach((k) => objects.delete(k)),
  };
  return { bucket, objects };
}

function sample() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE "Client" ("id" TEXT PRIMARY KEY, "nom" TEXT, "solde" INTEGER, "photo" BLOB);
    CREATE TABLE "Journal" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "texte" TEXT NOT NULL);
    CREATE INDEX "Client_nom" ON "Client"("nom");
    CREATE TRIGGER "journal_client" AFTER INSERT ON "Client" BEGIN INSERT INTO "Journal" ("texte") VALUES ('ajout ' || NEW."id"); END;
  `);
  db.prepare(`INSERT INTO "Client" VALUES (?, ?, ?, ?)`).run("c1", "Kossi d'Adidogomé", 1500, Buffer.from([0, 255, 16]));
  db.prepare(`INSERT INTO "Client" VALUES (?, ?, ?, ?)`).run("c2", null, -20, null);
  for (let i = 0; i < 1203; i++) db.prepare(`INSERT INTO "Client" VALUES (?, ?, ?, NULL)`).run(`n${i}`, `Client ${i}`, i);
  return db;
}

describe("sauvegarde de la base", () => {
  it("écrit les valeurs SQLite sans perte (apostrophes, NULL, octets)", () => {
    expect(sqlValue("d'Adidogomé")).toBe("'d''Adidogomé'");
    expect(sqlValue(null)).toBe("NULL");
    expect(sqlValue(42)).toBe("42");
    expect(sqlValue([0, 255, 16])).toBe("X'00ff10'");
    expect(sqlValue(new Uint8Array([1, 2]).buffer)).toBe("X'0102'");
  });

  it("le fichier se rejoue dans une base neuve à l'identique, sans rejouer les déclencheurs", async () => {
    const db = sample();
    const { sql, tables, rows } = await dumpDatabase(reader(db));
    expect(tables).toBe(2);
    expect(rows).toBe(1205 + 1205); // clients + lignes du journal écrites par le déclencheur

    const copy = new Database(":memory:");
    copy.exec(sql);
    for (const table of ["Client", "Journal"]) {
      expect(copy.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all()).toEqual(db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all());
    }
    // Index et déclencheur recréés : un nouvel ajout est journalisé comme avant.
    copy.prepare(`INSERT INTO "Client" VALUES ('c3', 'Afi', 0, NULL)`).run();
    expect(copy.prepare(`SELECT COUNT(*) AS n FROM "Journal"`).get()).toEqual({ n: 1206 });
    expect(copy.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'Client_nom'`).get()).toBeTruthy();
  });

  it("garde les 8 dernières sauvegardes et ne touche à rien d'autre dans le stockage", async () => {
    const old = Array.from({ length: BACKUPS_KEPT }, (_, i) => `${BACKUP_PREFIX}zedeka-2026-10-0${i + 1}.sql`);
    const { bucket, objects } = fakeBucket([...old, "photos/menu.jpg"]);
    const now = new Date("2027-01-03T02:40:00Z");
    const r = await backupDatabase(reader(sample()), bucket, now);
    expect(r).toMatchObject({ tables: 2, deleted: 1 });
    expect(r.key).toMatch(/^sauvegardes\/zedeka-2027-01-03-[0-9a-f-]{36}\.sql$/);
    expect(r.key).not.toBe(backupKey(now)); // suffixe aléatoire, différent à chaque fois
    expect(objects.has(old[0])).toBe(false);
    expect(objects.has(r.key)).toBe(true);
    expect(objects.has("photos/menu.jpg")).toBe(true);
    expect([...objects.keys()].filter((k) => k.startsWith(BACKUP_PREFIX))).toHaveLength(BACKUPS_KEPT);
  });

  it("une fois par semaine : dimanche 2 h 40, heure de Lomé", () => {
    expect(isBackupTime(new Date("2027-01-03T02:40:00Z"))).toBe(true);
    expect(isBackupTime(new Date("2027-01-03T02:41:00Z"))).toBe(false);
    expect(isBackupTime(new Date("2027-01-04T02:40:00Z"))).toBe(false);
  });
});
