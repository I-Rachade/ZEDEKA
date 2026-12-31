// Serveur local Zedeka (« Zedeka Box ») : la même API que le cloud (src/app.ts), lancée avec Node.js sur l'ordinateur
// ou la caisse du restaurant, avec une base SQLite sur le disque à la place de D1. Voir serveur-local/README.md.
//
//   ZEDEKA_BOX_DATA=./box-data PORT=8080 npx tsx src/box/node.ts
//
// Un seul port pour tout le restaurant :
//   /api/live  → temps réel des écrans (WebSocket local, src/box/localHub.ts)
//   /api/*     → API Zedeka
//   le reste   → site Zedeka (Next.js « standalone » lancé à côté, NEXT_ORIGIN, par défaut http://127.0.0.1:3000)
// En tâche de fond : tickets cuisine sur les imprimantes réseau (box.json) et sauvegarde de nuit.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { Duplex } from "node:stream";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PrismaBetterSQLite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import Database from "better-sqlite3";
import { createApp } from "../app.js";
import { withoutCrossRequestBatching } from "../db.js";
import { channelOf, withLive } from "../live.js";
import { createNotifier } from "../notify.js";
import { backupDue, backupNow } from "./backup.js";
import { loadConfig, loadSecret } from "./config.js";
import { diskStore } from "./diskStore.js";
import { prepareKitchenTable, printPendingTickets } from "./kitchenPrint.js";
import { createLocalHub } from "./localHub.js";
import { createSyncClient, SyncError } from "./syncClient.js";
import { applyMigrations } from "./migrate.js";
import { HTTPS_OFFSET, loadOrCreateTls } from "./tls.js";

export const BOX_VERSION = "1.0.0";

const dataDir = resolve(process.env.ZEDEKA_BOX_DATA ?? "./box-data");
mkdirSync(dataDir, { recursive: true });
const dbPath = join(dataDir, "zedeka.db");
const config = loadConfig(dataDir);
const secret = process.env.ADMIN_SECRET || loadSecret(dataDir);
const port = Number(process.env.PORT ?? 8080);
const httpsPort = Number(process.env.HTTPS_PORT ?? port + HTTPS_OFFSET);
const nextOrigin = new URL(process.env.NEXT_ORIGIN ?? "http://127.0.0.1:3000");

// WAL : les lectures des écrans (cuisine, salle) ne bloquent pas les écritures de la caisse.
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
// Paquet du serveur local : ZEDEKA_MIGRATIONS désigne le dossier des migrations livré à côté du programme.
const migrationsDir = process.env.ZEDEKA_MIGRATIONS ? pathToFileURL(resolve(process.env.ZEDEKA_MIGRATIONS) + "/") : new URL("../../migrations/", import.meta.url);
const schemaVersion = applyMigrations(db, migrationsDir);
prepareKitchenTable(db);

const hub = createLocalHub(() => secret);
// Certificat du serveur (créé une fois) : sans lui, pas de https, et le micro reste refusé sur les tablettes.
const tls = await loadOrCreateTls(dataDir, lanAddresses()).catch((e) => {
  console.error("certificat https", e);
  return null;
});
// Synchronisation avec le cloud, une fois le serveur relié à son restaurant (page « Serveur local », code de l'équipe).
const sync = createSyncClient({
  dbPath,
  cloudUrl: process.env.ZEDEKA_CLOUD_URL || config.cloudUrl,
  version: BOX_VERSION,
  schemaVersion,
  onApplied: (owner) => hub.publish([`${owner.kind}:${owner.id}`, "admin"]),
});
const base = withoutCrossRequestBatching(new PrismaClient({ adapter: new PrismaBetterSQLite3({ url: `file:${dbPath}` }) }));
const prisma = withLive(base, hub.publish, (p) => void p.catch((e) => console.error("temps réel", e)));

// Pas d'Internet garanti : ni Web Push ni Firebase ni SMS. Une notification réveille seulement les écrans ouverts.
const baseNotifier = createNotifier(prisma, { vapid: null, fcm: null, silent: true });
const notifier: typeof baseNotifier = {
  ...baseNotifier,
  push: (role, subject, payload) => {
    const channel = channelOf(role, subject);
    if (channel) hub.publish([channel]);
    return baseNotifier.push(role, subject, payload);
  },
  // Appels et talkie entre équipiers (src/directCall.ts, src/teamVoice.ts) : les écrans du restaurant se réveillent.
  pushMember: (role, subject, member, payload) => {
    const channel = channelOf(role, subject);
    if (channel) hub.publish([channel]);
    return baseNotifier.pushMember?.(role, subject, member, payload) ?? Promise.resolve(0);
  },
  staff: (category, payload) => {
    hub.publish(["admin"]);
    return baseNotifier.staff(category, payload);
  },
};

const api = createApp(prisma, {
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? `http://localhost:${port}`,
  zedekaWhatsapp: process.env.ZEDEKA_WHATSAPP ?? "",
  adminPassword: process.env.ADMIN_PASSWORD ?? "",
  adminSecret: secret,
  files: diskStore(join(dataDir, "fichiers")),
  notifier,
  online: async () => hub.counts(),
  // Hors ligne : pas d'itinéraires ni de prix à la distance par la route.
  roadPricing: false,
  catalogCacheMs: 0,
  // Appels dans l'appli par le Wi-Fi du restaurant : les écrans se réveillent par le temps réel local, et la voix passe
  // directement d'un appareil à l'autre (aucun serveur STUN ou relais : il n'y a peut-être pas d'Internet).
  calls: { publish: hub.publish, ice: async () => [] },
});

// Adresses du serveur sur le réseau du restaurant (à saisir ou scanner sur les tablettes et les POS).
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a): a is NonNullable<typeof a> => !!a && a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
}

// Fiche du serveur : l'appli restaurant l'interroge au démarrage pour savoir si le serveur local répond.
function boxInfo(res: ServerResponse) {
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
  res.end(
    JSON.stringify({
      box: true,
      name: config.name,
      version: BOX_VERSION,
      schemaVersion,
      addresses: lanAddresses().map((a) => `${a}:${port}`),
      // Connexion sécurisée (src/box/tls.ts) : port et empreinte du certificat, vérifiée par l'appli restaurant.
      ...(tls ? { httpsPort, certSha256: tls.sha256 } : {}),
    }),
  );
}

// Site Zedeka : relayé tel quel vers le serveur Next.js local.
function proxyToSite(req: IncomingMessage, res: ServerResponse) {
  const upstream = httpRequest(
    { protocol: nextOrigin.protocol, hostname: nextOrigin.hostname, port: nextOrigin.port, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-host": req.headers.host ?? "" } },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(503, { "Content-Type": "text/html; charset=utf-8", "Retry-After": "5" });
    res.end('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Zedeka</title><p style="font-family:sans-serif">Le serveur local démarre… La page se recharge toute seule.</p>');
  });
  req.pipe(upstream);
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((ok) => {
    let text = "";
    req.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
      if (text.length > 10_000) req.destroy();
    });
    req.on("end", () => {
      try {
        ok(JSON.parse(text || "{}") as Record<string, unknown>);
      } catch {
        ok({});
      }
    });
    req.on("error", () => ok({}));
  });
}

// Page « Serveur local » : état de la synchronisation, appairage avec le code donné par l'équipe, synchro immédiate.
async function boxRoutes(path: string, req: IncomingMessage, res: ServerResponse) {
  if (path === "/api/box/status" && req.method === "GET") {
    return sendJson(res, 200, { ...sync.status(), name: config.name, version: BOX_VERSION, schemaVersion, addresses: lanAddresses().map((a) => `${a}:${port}`) });
  }
  if (path === "/api/box/pair" && req.method === "POST") {
    const body = await readJson(req);
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : config.name;
    if (!/^[A-Z0-9]{8}$/.test(code)) return sendJson(res, 400, { error: "Le code a 8 caractères" });
    try {
      return sendJson(res, 200, await sync.pair(code, name));
    } catch (e) {
      return sendJson(res, 400, { error: e instanceof SyncError ? e.userMessage : "Appairage impossible" });
    }
  }
  if (path === "/api/box/sync" && req.method === "POST") {
    await sync.syncOnce();
    return sendJson(res, 200, sync.status());
  }
  return sendJson(res, 404, { error: "Introuvable" });
}

const handle = (req: IncomingMessage, res: ServerResponse) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/api/box/info") return boxInfo(res);
  if (path.startsWith("/api/box/")) return void boxRoutes(path, req, res);
  if (path === "/api" || path.startsWith("/api/")) return api(req, res);
  return proxyToSite(req, res);
};
const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
  if ((req.url ?? "").split("?")[0] === "/api/live") return hub.handleUpgrade(req, socket, head);
  socket.destroy();
};
const server = createServer(handle);
server.on("upgrade", upgrade);
// Même site et même API en https (micro autorisé pour les appels et le talkie) : port du serveur + 363 (8443).
const secure = tls ? createHttpsServer({ key: tls.key, cert: tls.cert }, handle) : null;
secure?.on("upgrade", upgrade);

// Tâches de fond : tickets cuisine toutes les 3 s, sauvegarde vérifiée toutes les 10 min.
let printing = false;
setInterval(() => {
  if (printing || !config.printers.length) return;
  printing = true;
  printPendingTickets(prisma, db, config.printers)
    .catch((e) => console.error("tickets cuisine", e))
    .finally(() => (printing = false));
}, 3000).unref();
const backupTick = () => {
  if (!backupDue(dataDir, config.backupHour)) return;
  backupNow(db, dataDir, { backupDir: config.backupDir, keep: config.keepBackups })
    .then((r) => console.log("Sauvegarde : %s%s", r.file, r.external ? ` et ${r.external}` : ""))
    .catch((e) => console.error("sauvegarde", e));
};
setInterval(backupTick, 10 * 60_000).unref();
sync.start(config.syncSeconds);

// Site Zedeka (Next.js autonome) lancé et surveillé par le serveur local quand ZEDEKA_SITE_DIR est donné (paquet
// Windows ou Linux) : un seul programme à démarrer. Arrêt inattendu : relancé 2 s plus tard.
function startSite(dir: string) {
  const script = join(dir, "server.js");
  if (!existsSync(script)) return console.error("Site introuvable : %s", script);
  const child = spawn(process.execPath, [script], {
    cwd: dir,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production", PORT: nextOrigin.port || "3000", HOSTNAME: nextOrigin.hostname, API_ORIGIN: `http://127.0.0.1:${port}` },
  });
  child.on("exit", (code) => {
    if (stopping) return;
    console.error("Site arrêté (code %s), relance dans 2 s", code);
    setTimeout(() => startSite(dir), 2000);
  });
  site = child;
}
// Android (appli Restaurant, ServeurLocalService) : un seul Node par appli, pas de second programme possible. Le site
// tourne alors dans le même Node que le serveur ; s'il s'arrête, tout le serveur s'arrête et Android le relance.
function startSiteInProcess(dir: string) {
  const script = join(dir, "server.js");
  if (!existsSync(script)) return console.error("Site introuvable : %s", script);
  Object.assign(process.env, { NODE_ENV: "production", PORT: nextOrigin.port || "3000", HOSTNAME: nextOrigin.hostname, API_ORIGIN: `http://127.0.0.1:${port}` });
  createRequire(import.meta.url)(script);
}
let site: ReturnType<typeof spawn> | null = null;
let stopping = false;
if (process.env.ZEDEKA_SITE_DIR) {
  const dir = resolve(process.env.ZEDEKA_SITE_DIR);
  if (process.env.ZEDEKA_SITE_INPROCESS === "1") startSiteInProcess(dir);
  else startSite(dir);
}

secure?.listen(httpsPort, () => console.log("  Connexion sécurisée (micro des appels et du talkie) : port %d", httpsPort));
server.listen(port, () => {
  console.log("Serveur local Zedeka « %s » (base %s, schéma %s)", config.name, dbPath, schemaVersion);
  for (const a of lanAddresses()) console.log("  Sur le réseau du restaurant : http://%s:%d", a, port);
  console.log("  Sur cet appareil : http://localhost:%d", port);
});

const stop = () => {
  stopping = true;
  site?.kill();
  hub.close();
  sync.close();
  server.close();
  secure?.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
