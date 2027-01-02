import { createHash, randomBytes, randomInt } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { bearer } from "./auth.js";
import type { Notifier } from "./notify.js";
import { issueLiveTicket, type LivePublisher } from "./live.js";
import { tableCallPanelRouter } from "./tableCalls.js";
import { teamVoiceRouter } from "./teamVoice.js";
import { directService, mountDirectCallRoutes } from "./directCall.js";
import type { CallConfig } from "./voiceCall.js";
import { firstError } from "./util.js";

// Montres connectées des serveurs (module watchesEnabled, 29 décembre 2026, demande de Rachade).
//
// 1. L'admin Zedeka ajoute la montre (backoffice, page Montres) : elle reçoit un numéro Zedeka (N° 1, 2, 3…, unique
//    dans tout Zedeka, à coller sur la montre) et un restaurant. Un code à 6 chiffres s'affiche, valable 15 minutes
//    (2 janvier 2027, demande de Rachade : avant, le gérant ajoutait lui-même ses montres).
// 2. Sur la montre (appli Zedeka Service, Wear OS ou Apple Watch), on tape ce code : la montre reçoit son jeton à elle.
//    Pas d'e-mail ni de mot de passe à taper sur un petit écran.
// 3. Le gérant attribue la montre à un serveur, et peut la passer à un autre au changement de service. La montre
//    affiche son numéro, pas le nom du serveur ; le nom se voit dans l'appli du restaurant et dans les conversations.
// 4. La montre lit les appels des tables du serveur (les mêmes que « Mes tables »), vibre, et répond « J'arrive » ou
//    « Fait » à sa place. Montre sans serveur : elle attend, rien n'est montré.
//
// Le jeton de la montre ne donne accès qu'à ces appels (pas aux commandes, ni à la caisse, ni aux réglages). Seule
// son empreinte SHA-256 est gardée. Nouveau code ou montre supprimée : l'ancien jeton ne marche plus.

export const WATCH_PAIRING_TTL_MS = 15 * 60_000;
export const WATCH_PLATFORMS = ["WEAR_OS", "WATCH_OS"] as const;
// Heure de dernière lecture notée au plus une fois par minute (la montre lit toutes les quelques secondes).
const SEEN_EVERY_MS = 60_000;

export const newWatchCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
export const isWatchCode = (code: string) => /^\d{6}$/.test(code);
export const newWatchToken = () => randomBytes(32).toString("base64url");
export const hashWatchToken = (token: string) => createHash("sha256").update(`zedeka-watch:${token}`).digest("hex");
const isWatchToken = (token: string) => token.length === 43 && /^[A-Za-z0-9_-]+$/.test(token);

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] ?? null;

// Code libre (aucune autre montre en attente avec le même) : quelques essais suffisent sur un million de codes.
async function freeCode(prisma: PrismaClient): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = newWatchCode();
    const taken = await prisma.staffWatch.findUnique({ where: { pairingCode: code }, select: { pairingExpiresAt: true } });
    if (!taken) return code;
    // Code expiré encore en base : libéré pour la nouvelle montre.
    if (!taken.pairingExpiresAt || taken.pairingExpiresAt.getTime() < Date.now()) {
      await prisma.staffWatch.updateMany({ where: { pairingCode: code }, data: { pairingCode: null, pairingExpiresAt: null } });
      return code;
    }
  }
  throw new Error("Aucun code libre, réessayez");
}

type WatchRow = {
  id: string;
  name: string;
  number?: number | null;
  owner?: string | null;
  waiterId: string | null;
  platform: string | null;
  pairingCode: string | null;
  pairingExpiresAt: Date | null;
  tokenHash: string | null;
  pairedAt: Date | null;
  lastSeenAt: Date | null;
  battery?: number | null;
  batteryAt?: Date | null;
  createdAt: Date;
  waiter?: { name: string } | null;
};

// Ce que voit le gérant : jamais l'empreinte du jeton ; le code seulement tant qu'il est valable.
export function watchView(w: WatchRow, now = Date.now()) {
  const codeLive = !!w.pairingCode && !!w.pairingExpiresAt && w.pairingExpiresAt.getTime() > now;
  return {
    id: w.id,
    name: w.name,
    number: w.number ?? null,
    label: watchLabel(w),
    owner: w.owner ?? null,
    waiterId: w.waiterId,
    waiterName: w.waiter?.name ?? null,
    platform: w.platform,
    paired: !!w.tokenHash,
    pairedAt: w.pairedAt,
    lastSeenAt: w.lastSeenAt,
    // Batterie dite par la montre (en %), seulement si récente (moins de 30 min).
    battery: w.battery != null && w.batteryAt && now - w.batteryAt.getTime() < 30 * 60_000 ? w.battery : null,
    pairingCode: codeLive ? w.pairingCode : null,
    pairingExpiresAt: codeLive ? w.pairingExpiresAt : null,
    createdAt: w.createdAt,
  };
}

// Ce que la montre affiche à la place du prénom du serveur : « N° 12 » (ancienne montre sans numéro : son nom).
export const watchLabel = (w: { number?: number | null; name: string }) => (w.number != null ? `N° ${w.number}` : w.name);

// Prochain numéro Zedeka libre : le plus grand + 1.
async function nextNumber(prisma: PrismaClient): Promise<number> {
  const top = await prisma.staffWatch.aggregate({ _max: { number: true } });
  return (top._max.number ?? 0) + 1;
}

const waiterInput = z.object({ waiterId: z.string().min(1).max(40).nullable() });

// --- Espace restaurant : /api/restaurant/watches (gérant et manageuse, module allumé) ---
// Les montres sont ajoutées et retirées par l'admin Zedeka ; le restaurant les attribue à ses serveurs et peut tirer
// un nouveau code d'appairage (montre réinitialisée).

export function watchPanelRouter(prisma: PrismaClient, restaurantOf: (res: Response) => string, clock: () => number = Date.now) {
  const router = Router();
  const include = { waiter: { select: { name: true } } } as const;

  const waiterOk = async (restaurantId: string, waiterId: string | null | undefined) =>
    !waiterId || !!(await prisma.restaurantStaff.findFirst({ where: { id: waiterId, restaurantId, role: "WAITER", active: true }, select: { id: true } }));

  router.get("/", async (_req, res) => {
    const restaurantId = restaurantOf(res);
    const [watches, waiters] = await Promise.all([
      prisma.staffWatch.findMany({ where: { restaurantId }, orderBy: [{ number: "asc" }, { createdAt: "asc" }], include }),
      prisma.restaurantStaff.findMany({ where: { restaurantId, role: "WAITER", active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    ]);
    res.json({ watches: watches.map((w) => watchView(w, clock())), waiters, exitCode: await exitCodeOf(prisma, restaurantId) });
  });

  // Code de sortie du mode kiosque : le gérant en tire un nouveau (ex. un serveur l'a vu).
  router.post("/exit-code", async (_req, res) => {
    const restaurantId = restaurantOf(res);
    const exitCode = newExitCode();
    await prisma.restaurant.update({ where: { id: restaurantId }, data: { watchExitCode: exitCode } });
    res.json({ exitCode });
  });

  // Ajout et retrait : par l'admin Zedeka seulement (montres numérotées par Zedeka, 2 janvier 2027).
  const byZedeka = (_req: Request, res: Response) => {
    res.status(403).json({ error: "Les montres sont ajoutées et retirées par Zedeka. Contactez Zedeka pour une nouvelle montre." });
  };
  router.post("/", byZedeka);

  // Serveur attribué (null : la montre ne montre plus rien jusqu'à la prochaine attribution).
  router.patch("/:id", async (req, res) => {
    const parsed = waiterInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const restaurantId = restaurantOf(res);
    if (!(await waiterOk(restaurantId, parsed.data.waiterId))) {
      res.status(404).json({ error: "Serveur introuvable" });
      return;
    }
    const { count } = await prisma.staffWatch.updateMany({ where: { id: String(req.params.id), restaurantId }, data: parsed.data });
    if (!count) {
      res.status(404).json({ error: "Montre introuvable" });
      return;
    }
    const w = await prisma.staffWatch.findUniqueOrThrow({ where: { id: String(req.params.id) }, include });
    res.json(watchView(w, clock()));
  });

  // Nouveau code (montre changée, réinitialisée ou perdue) : l'ancien jeton est refusé tout de suite.
  router.post("/:id/code", async (req, res) => {
    const restaurantId = restaurantOf(res);
    const { count } = await prisma.staffWatch.updateMany({
      where: { id: String(req.params.id), restaurantId },
      data: { pairingCode: await freeCode(prisma), pairingExpiresAt: new Date(clock() + WATCH_PAIRING_TTL_MS), tokenHash: null, pairedAt: null },
    });
    if (!count) {
      res.status(404).json({ error: "Montre introuvable" });
      return;
    }
    const w = await prisma.staffWatch.findUniqueOrThrow({ where: { id: String(req.params.id) }, include });
    res.json(watchView(w, clock()));
  });

  router.delete("/:id", byZedeka);

  return router;
}

// --- Backoffice Zedeka : /api/admin/watches (directeur) ---
// L'admin ajoute la montre avec son numéro et son restaurant, la passe à un autre restaurant ou la retire. Le module
// Montres du restaurant s'allume avec la première montre attribuée.

const numberInput = z.coerce.number().int("Numéro entier").min(1, "Numéro à partir de 1").max(99_999, "Numéro trop grand");
// Propriétaire : achetée par le restaurant, ou propriété de Zedeka (2 janvier 2027, demande de Rachade).
export const WATCH_OWNERS = ["RESTAURANT", "ZEDEKA"] as const;
const ownerInput = z.enum(WATCH_OWNERS, { message: "Choisissez le propriétaire de la montre" });
const adminCreateInput = z.object({ restaurantId: z.string().min(1).max(40), number: numberInput.nullish(), owner: ownerInput });
const adminUpdateInput = z.object({ restaurantId: z.string().min(1).max(40).optional(), number: numberInput.optional(), owner: ownerInput.optional() });

export function adminWatchesRouter(prisma: PrismaClient, clock: () => number = Date.now) {
  const router = Router();
  const include = { waiter: { select: { name: true } }, restaurant: { select: { id: true, name: true } } } as const;
  type Full = WatchRow & { restaurant: { id: string; name: string } };
  const view = (w: Full) => ({ ...watchView(w, clock()), restaurant: w.restaurant });

  const restaurantOk = async (id: string) => !!(await prisma.restaurant.findFirst({ where: { id, deletedAt: null }, select: { id: true } }));
  const numberTaken = async (number: number, except?: string) =>
    !!(await prisma.staffWatch.findFirst({ where: { number, ...(except ? { NOT: { id: except } } : {}) }, select: { id: true } }));

  router.get("/watches", async (_req, res) => {
    const [watches, restaurants] = await Promise.all([
      prisma.staffWatch.findMany({ orderBy: [{ number: "asc" }, { createdAt: "asc" }], include, take: 2000 }),
      prisma.restaurant.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, watchesEnabled: true } }),
    ]);
    res.json({ watches: watches.map((w) => view(w as Full)), restaurants, nextNumber: await nextNumber(prisma) });
  });

  router.post("/watches", async (req, res) => {
    const parsed = adminCreateInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const { restaurantId } = parsed.data;
    if (!(await restaurantOk(restaurantId))) {
      res.status(404).json({ error: "Restaurant introuvable" });
      return;
    }
    const number = parsed.data.number ?? (await nextNumber(prisma));
    if (await numberTaken(number)) {
      res.status(409).json({ error: `Le numéro ${number} est déjà pris` });
      return;
    }
    const w = await prisma.staffWatch.create({
      data: { restaurantId, number, owner: parsed.data.owner, name: `Montre ${number}`, pairingCode: await freeCode(prisma), pairingExpiresAt: new Date(clock() + WATCH_PAIRING_TTL_MS) },
      include,
    });
    await prisma.restaurant.update({ where: { id: restaurantId }, data: { watchesEnabled: true } });
    res.status(201).json(view(w as Full));
  });

  // Numéro corrigé, ou montre passée à un autre restaurant : elle est déconnectée (nouveau code) et n'a plus de serveur.
  router.patch("/watches/:id", async (req, res) => {
    const parsed = adminUpdateInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const id = String(req.params.id);
    const current = await prisma.staffWatch.findUnique({ where: { id }, select: { restaurantId: true, owner: true } });
    if (!current) {
      res.status(404).json({ error: "Montre introuvable" });
      return;
    }
    const { restaurantId, number, owner } = parsed.data;
    if (number != null && (await numberTaken(number, id))) {
      res.status(409).json({ error: `Le numéro ${number} est déjà pris` });
      return;
    }
    const moved = !!restaurantId && restaurantId !== current.restaurantId;
    // Montre achetée par le restaurant : elle reste chez lui (corriger d'abord le propriétaire si c'était une erreur).
    if (moved && (owner ?? current.owner) === "RESTAURANT") {
      res.status(409).json({ error: "Cette montre a été achetée par le restaurant : elle ne peut pas passer à un autre restaurant." });
      return;
    }
    if (moved && !(await restaurantOk(restaurantId))) {
      res.status(404).json({ error: "Restaurant introuvable" });
      return;
    }
    const w = await prisma.staffWatch.update({
      where: { id },
      data: {
        ...(number != null ? { number, name: `Montre ${number}` } : {}),
        ...(owner ? { owner } : {}),
        ...(moved
          ? { restaurantId, waiterId: null, tokenHash: null, pairedAt: null, pairingCode: await freeCode(prisma), pairingExpiresAt: new Date(clock() + WATCH_PAIRING_TTL_MS) }
          : {}),
      },
      include,
    });
    if (moved) await prisma.restaurant.update({ where: { id: restaurantId }, data: { watchesEnabled: true } });
    res.json(view(w as Full));
  });

  // Nouveau code d'appairage (montre préparée au bureau avant la livraison, ou réinitialisée).
  router.post("/watches/:id/code", async (req, res) => {
    const { count } = await prisma.staffWatch.updateMany({
      where: { id: String(req.params.id) },
      data: { pairingCode: await freeCode(prisma), pairingExpiresAt: new Date(clock() + WATCH_PAIRING_TTL_MS), tokenHash: null, pairedAt: null },
    });
    if (!count) {
      res.status(404).json({ error: "Montre introuvable" });
      return;
    }
    const w = await prisma.staffWatch.findUniqueOrThrow({ where: { id: String(req.params.id) }, include });
    res.json(view(w as Full));
  });

  // Montre retirée (perdue, rendue) : son jeton ne marche plus. Montre achetée par le restaurant : Zedeka ne la retire pas.
  router.delete("/watches/:id", async (req, res) => {
    const w = await prisma.staffWatch.findUnique({ where: { id: String(req.params.id) }, select: { owner: true } });
    if (w?.owner === "RESTAURANT") {
      res.status(409).json({ error: "Cette montre a été achetée par le restaurant : Zedeka ne peut pas la retirer." });
      return;
    }
    const { count } = await prisma.staffWatch.deleteMany({ where: { id: String(req.params.id) } });
    res.status(count ? 204 : 404).end();
  });

  return router;
}

// --- Code de sortie du mode kiosque (30 déc. 2026) ---

export const newExitCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

// Code du restaurant, créé à la première lecture.
export async function exitCodeOf(prisma: PrismaClient, restaurantId: string): Promise<string> {
  const r = await prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { watchExitCode: true } });
  if (r?.watchExitCode) return r.watchExitCode;
  const code = newExitCode();
  await prisma.restaurant.updateMany({ where: { id: restaurantId, watchExitCode: null }, data: { watchExitCode: code } });
  const again = await prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { watchExitCode: true } });
  return again?.watchExitCode ?? code;
}

// Essais ratés par montre : 5 erreurs, puis 5 min d'attente (contre les essais au hasard).
const EXIT_TRIES = 5;
const EXIT_LOCK_MS = 5 * 60_000;
const exitFails = new Map<string, { n: number; until: number }>();

// --- La montre elle-même : /api/montre ---

const pairInput = z.object({
  code: z.string().trim().refine(isWatchCode, "Le code a 6 chiffres"),
  platform: z.enum(WATCH_PLATFORMS).nullish(),
});

type WatchLocals = { watchId: string; restaurantId: string; restaurantName: string; watchName: string; watchNumber: number | null; waiterId: string | null; waiterName: string | null };
const watchOf = (res: Response) => res.locals.watch as WatchLocals;

// liveSecret : clé des tickets temps réel (ADMIN_SECRET). Absente : pas de temps réel, la montre lit en boucle comme avant.
// Sous ce niveau (en %), hors charge, la batterie de la montre est faible : le gérant est prévenu.
export const LOW_BATTERY = 20;

export function watchDeviceRouter(prisma: PrismaClient, notifier: Notifier | null = null, clock: () => number = Date.now, publish?: LivePublisher, calls: CallConfig = {}, liveSecret = "") {
  const router = Router();

  router.post("/pair", async (req, res) => {
    const parsed = pairInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const wrong = "Code faux ou expiré. Demandez un nouveau code au gérant.";
    const w = await prisma.staffWatch.findUnique({
      where: { pairingCode: parsed.data.code },
      include: { restaurant: { select: { name: true, watchesEnabled: true, active: true, deletedAt: true } }, waiter: { select: { name: true } } },
    });
    const now = clock();
    if (!w || !w.pairingExpiresAt || w.pairingExpiresAt.getTime() < now || !w.restaurant.watchesEnabled || !w.restaurant.active || w.restaurant.deletedAt) {
      res.status(401).json({ error: wrong });
      return;
    }
    const token = newWatchToken();
    // Code effacé dans le même geste : un code ne sert qu'une fois, même tapé sur deux montres en même temps.
    const { count } = await prisma.staffWatch.updateMany({
      where: { id: w.id, pairingCode: parsed.data.code },
      data: { pairingCode: null, pairingExpiresAt: null, tokenHash: hashWatchToken(token), pairedAt: new Date(now), lastSeenAt: new Date(now), platform: parsed.data.platform ?? null },
    });
    if (!count) {
      res.status(401).json({ error: wrong });
      return;
    }
    res.json({ token, watchName: watchLabel(w), watchNumber: w.number ?? null, restaurantName: w.restaurant.name, waiterName: w.waiter?.name ?? null });
  });

  // Toutes les autres routes : le jeton de la montre. Restaurant arrêté ou module éteint : 403, la montre l'affiche.
  router.use(async (req: Request, res: Response, next: NextFunction) => {
    const token = bearer(req);
    const w = isWatchToken(token)
      ? await prisma.staffWatch.findUnique({
          where: { tokenHash: hashWatchToken(token) },
          include: { restaurant: { select: { name: true, watchesEnabled: true, active: true, deletedAt: true } }, waiter: { select: { name: true, active: true, role: true } } },
        })
      : null;
    if (!w) {
      res.status(401).json({ error: "Montre déconnectée. Demandez un nouveau code au gérant." });
      return;
    }
    if (!w.restaurant.watchesEnabled || !w.restaurant.active || w.restaurant.deletedAt) {
      res.status(403).json({ error: "Les montres ne sont pas activées pour ce restaurant." });
      return;
    }
    const now = clock();
    // Batterie de la montre (en-tête X-Watch-Battery, 0 à 100) : gardée quand elle change ou toutes les 5 min.
    const level = Number(req.header("x-watch-battery"));
    const battery = req.header("x-watch-battery") != null && Number.isInteger(level) && level >= 0 && level <= 100 ? level : null;
    const batteryDue = battery != null && (battery !== w.battery || !w.batteryAt || now - w.batteryAt.getTime() > 5 * 60_000);
    if (!w.lastSeenAt || now - w.lastSeenAt.getTime() > SEEN_EVERY_MS || batteryDue) {
      await prisma.staffWatch
        .update({ where: { id: w.id }, data: { lastSeenAt: new Date(now), ...(batteryDue ? { battery, batteryAt: new Date(now) } : {}) } })
        .catch(() => {});
    }
    // Batterie faible (1er janvier 2027, idée 4 de la maquette) : la montre passe sous 20 % hors charge, le gérant est
    // prévenu une fois sur l'appli restaurant (nouvelle alerte seulement après être repassée à 20 % ou plus).
    const charging = req.header("x-watch-charging") === "1";
    if (notifier && battery != null && battery < LOW_BATTERY && !charging && (w.battery == null || w.battery >= LOW_BATTERY)) {
      const who = w.waiter?.name ? ` (${w.waiter.name.split(" ")[0]})` : "";
      void notifier
        .push("restaurant", w.restaurantId, {
          title: "Montre : batterie faible",
          body: `${w.number != null ? `Montre N° ${w.number}` : w.name}${who} : ${battery} %. À mettre en charge à la pause.`,
          url: "/restaurant/montres",
          tag: `watch-battery-${w.id}`,
        })
        .catch(() => 0);
    }
    // Serveur désactivé ou devenu caissière : la montre attend une nouvelle attribution.
    const waiter = w.waiterId && w.waiter?.active && w.waiter.role === "WAITER" ? { id: w.waiterId, name: w.waiter.name } : null;
    const locals: WatchLocals = { watchId: w.id, restaurantId: w.restaurantId, restaurantName: w.restaurant.name, watchName: watchLabel(w), watchNumber: w.number ?? null, waiterId: waiter?.id ?? null, waiterName: waiter?.name ?? null };
    res.locals.watch = locals;
    next();
  });

  // Sortie du mode kiosque : la montre envoie le code tapé par le gérant.
  router.post("/kiosk/exit", async (req, res) => {
    const w = watchOf(res);
    const code = String((req.body as { code?: unknown } | undefined)?.code ?? "").trim();
    const fails = exitFails.get(w.watchId);
    if (fails && fails.until > clock()) {
      res.status(429).json({ error: "Trop d'essais. Réessaie dans 5 minutes." });
      return;
    }
    const expected = await exitCodeOf(prisma, w.restaurantId);
    if (!/^\d{6}$/.test(code) || code !== expected) {
      const n = (fails && fails.until <= clock() && fails.n >= EXIT_TRIES ? 0 : fails?.n ?? 0) + 1;
      exitFails.set(w.watchId, { n, until: n >= EXIT_TRIES ? clock() + EXIT_LOCK_MS : 0 });
      res.status(403).json({ error: "Code faux. Le code est sur la page Montres du backoffice." });
      return;
    }
    exitFails.delete(w.watchId);
    res.json({ ok: true });
  });

  // Bilan du service (montre, « Fin de service ») : appels de ses tables auxquels le serveur a répondu aujourd'hui
  // (heure de Lomé = UTC) et son temps moyen de réponse.
  router.get("/summary", async (_req, res) => {
    const w = watchOf(res);
    if (!w.waiterId || !w.waiterName) {
      res.json({ answered: 0, avgResponseSec: null });
      return;
    }
    const now = new Date(clock());
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const rows = await prisma.tableCall.findMany({
      where: { restaurantId: w.restaurantId, ackBy: w.waiterName, ackAt: { gte: day } },
      select: { rungAt: true, ackAt: true },
      take: 1000,
    });
    const waits = rows.map((c) => c.ackAt!.getTime() - c.rungAt.getTime()).filter((ms) => ms >= 0);
    res.json({ answered: waits.length, avgResponseSec: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length / 1000) : null });
  });

  // Qui porte la montre, pour l'écran d'accueil de la montre.
  router.get("/me", (_req, res) => {
    const w = watchOf(res);
    // watchName : ce que la montre affiche (« N° 12 ») ; le nom du serveur reste pour les conversations et le talkie.
    res.json({ watchName: w.watchName, watchNumber: w.watchNumber, restaurantName: w.restaurantName, waiterName: w.waiterName, waiterFirstName: firstName(w.waiterName) });
  });

  // Temps réel (audit du 31 déc. 2026 : les montres faisaient plus de 34 000 lectures par semaine, une toutes les 4 à
  // 5 s). La montre ouvre une connexion /api/live avec ce ticket et ne relit /calls, /ringing et /talkie qu'au signal
  // « changed » (plus une lecture de secours, lente). Canaux : le restaurant (appels de toute la salle, talkie, appels
  // directs) et le serveur attribué (appels qui ne sonnent que chez lui). Le signal ne porte aucune donnée.
  router.get("/realtime", (_req, res) => {
    if (!liveSecret) {
      res.json({ ticket: null });
      return;
    }
    const w = watchOf(res);
    const channels = ["watch", `restaurant:${w.restaurantId}`, ...(w.waiterId ? [`restaurant-waiter:${w.waiterId}`] : [])];
    res.set("Cache-Control", "no-store").json({ ticket: issueLiveTicket(liveSecret, channels, clock()) });
  });

  // Appels : les mêmes routes que « Mes tables » (GET /calls, POST /calls/:id/ack, /done), vues par le serveur attribué.
  // Montre sans serveur : liste vide (et assigned: false), aucune réponse possible.
  router.use("/calls", (req, res, next) => {
    const w = watchOf(res);
    if (w.waiterId) return next();
    if (req.method === "GET" && (req.path === "/" || req.path === "")) {
      res.json({ calls: [], stats: { answered: 0, avgResponseSec: null }, assigned: false });
      return;
    }
    res.status(403).json({ error: "Cette montre n'est attribuée à aucun serveur." });
  });
  router.use(
    "/calls",
    tableCallPanelRouter(
      prisma,
      (res) => watchOf(res).restaurantId,
      (res) => watchOf(res).waiterName ?? "",
      clock,
      (res) => watchOf(res).waiterId,
      notifier,
    ),
  );

  // Appel d'un collègue qui sonne pour le serveur (src/directCall.ts), par ex. le gérant depuis « Appels » (30 déc. 2026,
  // essai de Rachade : la montre ne sonnait pas). La montre vibre et l'affiche ; on décroche sur l'appli ou on y va.
  const direct = directService(prisma, notifier ?? ({} as Notifier), calls, clock);
  const lineOfWatch = (res: Response) => {
    const w = watchOf(res);
    return { party: { kind: "STAFF" as const, id: w.waiterId ?? "" }, user: `watch:${w.watchId}` };
  };
  router.get("/ringing", async (_req, res) => {
    const w = watchOf(res);
    const call = w.waiterId ? await direct.incoming(lineOfWatch(res)) : null;
    const row = call ? await prisma.directCall.findUnique({ where: { id: call.callId }, select: { callerParty: true } }) : null;
    res.json({ call: call && row ? { id: call.callId, name: call.name, peer: row.callerParty, ringsUntil: call.ringsUntil } : null });
  });
  // Décrocher sur la montre (30 déc. 2026, demande de Rachade) : les mêmes routes que l'appli (/voice/calls/with/:peer,
  // /ice, /:callId/answer, /:callId/end), sur la ligne du serveur attribué. Montre sans serveur : refusé.
  const voice = Router();
  voice.use((_req, res, next) => {
    if (watchOf(res).waiterId) return next();
    res.status(403).json({ error: "Cette montre n'est attribuée à aucun serveur." });
  });
  mountDirectCallRoutes(voice, prisma, notifier ?? ({} as Notifier), calls, lineOfWatch, { clock });
  router.use("/voice", voice);

  // Talkie de l'équipe (src/teamVoice.ts) : la montre parle au nom du serveur attribué. Montre sans serveur : refusé.
  router.use(
    "/talkie",
    teamVoiceRouter(
      prisma,
      notifier,
      (res) => {
        const w = watchOf(res);
        return w.waiterId ? { restaurantId: w.restaurantId, key: `staff:${w.waiterId}`, name: w.waiterName ?? "Serveur", role: "WAITER" } : null;
      },
      { publish, clock },
    ),
  );

  return router;
}
