import { ownerOf, SYNCED_MODELS } from "./scope.js";

// Déclencheurs SQLite qui notent chaque changement des tables synchronisées dans un journal :
// - côté cloud (D1), dans "SyncLog" (migration 0141, générée par ce fichier : voir sync.test.ts) ;
// - côté serveur local, dans "box_outbox" (créés au démarrage par src/box/syncClient.ts).
// Le journal ne garde que la table, l'id de la ligne, l'opération et l'heure : la ligne elle-même est relue au moment
// de l'envoi, toujours dans son dernier état.

export type JournalTable = "SyncLog" | "box_outbox";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export function journalTriggers(journal: JournalTable): string[] {
  const out: string[] = [];
  for (const m of SYNCED_MODELS) {
    // Tables réglées par le cloud : le serveur local ne les renvoie jamais (ses écritures locales, comme le compteur
    // d'essais du code PIN, restent sur place et la prochaine version du cloud les remplace).
    if (journal === "box_outbox" && m.policy === "CLOUD") continue;
    for (const op of ["INSERT", "UPDATE", "DELETE"] as const) {
      const row = op === "DELETE" ? "OLD" : "NEW";
      const owner = ownerOf(m, row) ?? "NULL";
      const name = `${journal}_${m.model}_${op.toLowerCase()}`;
      const values =
        journal === "SyncLog"
          ? `INSERT INTO "SyncLog" ("ownerId", "model", "rowId", "op", "at") VALUES (${owner}, '${m.model}', ${row}."id", '${op === "DELETE" ? "DELETE" : "UPSERT"}', ${NOW});`
          : `INSERT INTO "box_outbox" ("model", "rowId", "op", "at") VALUES ('${m.model}', ${row}."id", '${op === "DELETE" ? "DELETE" : "UPSERT"}', ${NOW});`;
      // Cloud : seulement pour les restaurants (ou marchands) qui ont un serveur local (les autres n'ont rien à synchroniser, le journal
      // resterait à vide). Le serveur local applique aussi cette migration, mais n'a aucun BoxDevice : rien n'y est noté.
      const when =
        journal === "SyncLog"
          ? `\nWHEN EXISTS (SELECT 1 FROM "BoxDevice" WHERE "revokedAt" IS NULL${m.owner ? ` AND "${m.kind === "merchant" ? "merchantId" : "restaurantId"}" = ${owner}` : ` AND "restaurantId" IS NOT NULL`})`
          : "";
      out.push(`CREATE TRIGGER IF NOT EXISTS "${name}" AFTER ${op} ON "${m.model}"${when}\nBEGIN\n    ${values}\nEND;`);
    }
  }
  return out;
}
