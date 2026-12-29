// Serveur local Zedeka (« Zedeka Box ») : la même API que le cloud (src/app.ts), lancée avec Node.js sur l'ordinateur
// ou la caisse du restaurant, avec une base SQLite sur le disque à la place de D1. Voir serveur-local/README.md.
//
//   ZEDEKA_BOX_DATA=./box-data PORT=8787 npx tsx src/box/node.ts
//
// Étape 0 du plan (preuve de faisabilité) : l'API démarre et répond hors ligne. Viendront ensuite la synchronisation
// avec le cloud (src/sync), le temps réel des écrans en local et l'impression des tickets.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { PrismaBetterSQLite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import Database from "better-sqlite3";
import { createApp } from "../app.js";
import { withoutCrossRequestBatching } from "../db.js";
import { diskStore } from "./diskStore.js";
import { applyMigrations } from "./migrate.js";

const dataDir = resolve(process.env.ZEDEKA_BOX_DATA ?? "./box-data");
mkdirSync(dataDir, { recursive: true });
const dbPath = join(dataDir, "zedeka.db");

// WAL : les lectures des écrans (cuisine, salle) ne bloquent pas les écritures de la caisse.
const raw = new Database(dbPath);
raw.pragma("journal_mode = WAL");
raw.pragma("foreign_keys = ON");
const schemaVersion = applyMigrations(raw, new URL("../../migrations/", import.meta.url));
raw.close();

const prisma = withoutCrossRequestBatching(new PrismaClient({ adapter: new PrismaBetterSQLite3({ url: `file:${dbPath}` }) }));
const port = Number(process.env.PORT ?? 8787);

createApp(prisma, {
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? `http://localhost:${port}`,
  zedekaWhatsapp: process.env.ZEDEKA_WHATSAPP ?? "",
  adminPassword: process.env.ADMIN_PASSWORD ?? "",
  adminSecret: process.env.ADMIN_SECRET ?? "",
  files: diskStore(join(dataDir, "fichiers")),
  // Hors ligne : pas d'itinéraires ni de prix à la distance par la route.
  roadPricing: false,
  catalogCacheMs: 0,
}).listen(port, () => {
  console.log(`Serveur local Zedeka : http://localhost:${port} (base ${dbPath}, schéma ${schemaVersion})`);
});
