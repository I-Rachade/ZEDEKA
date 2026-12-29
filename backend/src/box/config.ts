import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// Réglages du serveur local, dans <dossier des données>/box.json (modifiable à la main ou par l'installateur).
// Exemple :
// {
//   "name": "Chez Tante Ama",
//   "printers": [{ "name": "Cuisine", "host": "192.168.1.50", "width": 48 }],
//   "backupDir": "E:\\Sauvegardes-Zedeka"
// }
const printerSchema = z.object({
  name: z.string().min(1).max(40),
  host: z.string().min(1).max(100),
  port: z.number().int().min(1).max(65535).default(9100),
  width: z.union([z.literal(32), z.literal(48)]).default(48),
  // Restaurant dont les tickets cuisine sortent sur cette imprimante ; vide : tous les restaurants du serveur.
  restaurantId: z.string().max(40).optional(),
});

const configSchema = z.object({
  name: z.string().max(80).default("Serveur local Zedeka"),
  printers: z.array(printerSchema).max(10).default([]),
  backupDir: z.string().max(300).optional(),
  // Heure (Lomé, UTC) de la sauvegarde de nuit.
  backupHour: z.number().int().min(0).max(23).default(3),
  keepBackups: z.number().int().min(1).max(90).default(14),
  // Synchronisation avec le cloud (une fois appairé par la page « Serveur local ») : adresse et rythme.
  cloudUrl: z.string().url().max(200).default("https://zedeka.poinderecharge.com"),
  syncSeconds: z.number().int().min(2).max(600).default(5),
});

export type BoxConfig = z.infer<typeof configSchema>;
export type PrinterConfig = z.infer<typeof printerSchema>;

export function loadConfig(dataDir: string): BoxConfig {
  const path = join(dataDir, "box.json");
  const text = readIfExists(path);
  if (text != null) return configSchema.parse(JSON.parse(text));
  const initial = configSchema.parse({});
  // « wx » : jamais d'écrasement d'un box.json créé entre-temps.
  writeFileSync(path, `${JSON.stringify(initial, null, 2)}\n`, { flag: "wx" });
  return initial;
}

// Secret propre au serveur local (signature des sessions et des tickets temps réel), créé au premier démarrage.
// Jamais le secret du cloud : un serveur volé ne permet pas de se connecter au cloud.
export function loadSecret(dataDir: string): string {
  const path = join(dataDir, "secret");
  const existing = readIfExists(path);
  if (existing != null) return existing.trim();
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(path, secret, { mode: 0o600, flag: "wx" });
  return secret;
}

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
